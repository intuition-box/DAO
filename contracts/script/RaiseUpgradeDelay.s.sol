// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

/// @notice Prints the two transactions the DAO's Safe sends to raise the Timelock's delay to 7 days
///         (spec ADRs 0132, 0141): the first schedules `updateDelay(7 days)` on the Timelock with its
///         current delay, the second executes it once that delay has passed, at once while it is
///         0. `updateDelay` sets the delay of the operations scheduled after it only: an operation
///         scheduled before, and neither executed nor cancelled, stays ready to run at once. So the
///         script reads, in the Timelock's logs, every operation scheduled since its creation, and
///         refuses while one is still pending. Nothing is sent: the signers check each printed `to`,
///         `value` and `data` in the Safe's interface, and the Timelock records both under the
///         printed operation id (`CallScheduled`, `CallExecuted`). From then on every operation the
///         Safe schedules waits the 7 days, a change of the delay included.
contract RaiseUpgradeDelay is Script {
    /// @notice One transaction the Safe sends.
    /// @param to The contract called: the Timelock.
    /// @param value The TRUST sent: none.
    /// @param data The calldata.
    struct SafeTransaction {
        address to;
        uint256 value;
        bytes data;
    }

    /// @notice The Timelock already waits `RAISED_DELAY` or longer.
    /// @param delay The Timelock's delay, in seconds.
    error DelayAlreadyRaised(uint256 delay);

    /// @notice Operations the Timelock scheduled are neither executed nor cancelled, and each would
    ///         keep the delay it was scheduled with. The Safe executes or cancels each
    ///         (`cancel(id)` on the Timelock) before the raise.
    /// @param ids The pending operations, in the order they were first scheduled.
    error OperationsPending(bytes32[] ids);

    /// @notice The logs read do not hold the Timelock's creation, so they may miss an operation:
    ///         `TIMELOCK_DEPLOYMENT_BLOCK` comes after the block that created it.
    /// @param timelock The Timelock.
    error LogsMissTheCreation(address timelock);

    /// @notice A raise was scheduled under this salt before, and the Timelock never takes an
    ///         operation id twice: a later raise takes another `RAISE_SALT`.
    /// @param salt The salt.
    error SaltAlreadyUsed(bytes32 salt);

    /// @notice The delay the Safe raises the Timelock's to (spec ADR 0132).
    uint256 public constant RAISED_DELAY = 7 days;

    /// @notice The most blocks one query for logs covers.
    uint256 public constant LOG_SPAN = 100_000;

    /// @notice Reads `TIMELOCK_ADDRESS`, `TIMELOCK_DEPLOYMENT_BLOCK` and `RAISE_SALT` (0 when unset),
    ///         reads the Timelock's logs from that block to the current one, and prints the two
    ///         transactions and the operation id.
    /// @return schedule The first transaction.
    /// @return execute The second.
    function run() external view returns (SafeTransaction memory schedule, SafeTransaction memory execute) {
        // vm.envAddress and vm.envUint revert when the variable is unset.
        TimelockController timelock = TimelockController(payable(vm.envAddress("TIMELOCK_ADDRESS")));
        uint256 creationBlock = vm.envUint("TIMELOCK_DEPLOYMENT_BLOCK");
        bytes32 salt = vm.envOr("RAISE_SALT", bytes32(0));
        bytes32[] memory scheduled =
            scheduledOperations(timelock, logsOf(address(timelock), creationBlock, block.number));
        (schedule, execute) = transactions(timelock, scheduled, salt);
        console2.log("chain id", block.chainid);
        console2.log("TimelockController", address(timelock));
        console2.log("current delay (s)", timelock.getMinDelay());
        console2.log("logs read from block", creationBlock);
        console2.log("   to block", block.number);
        console2.log("operations scheduled, none pending", scheduled.length);
        console2.log("salt");
        console2.logBytes32(salt);
        console2.log("operation id");
        console2.logBytes32(operationId(timelock, salt));
        console2.log("1. schedule, to", schedule.to);
        console2.log("   value", schedule.value);
        console2.log("   data");
        console2.logBytes(schedule.data);
        console2.log("2. execute, once the current delay has passed, to", execute.to);
        console2.log("   value", execute.value);
        console2.log("   data");
        console2.logBytes(execute.data);
    }

    /// @notice The two transactions that raise `timelock`'s delay to `RAISED_DELAY`.
    /// @param timelock The enforcer's Timelock.
    /// @param scheduled Every operation the Timelock scheduled, as `scheduledOperations` reads them.
    /// @param salt The raise's salt: 0 for the first raise, another for each later one.
    /// @return schedule Schedules `updateDelay(RAISED_DELAY)` on the Timelock with its current
    ///         delay, the shortest it accepts.
    /// @return execute Executes it.
    function transactions(TimelockController timelock, bytes32[] memory scheduled, bytes32 salt)
        public
        view
        returns (SafeTransaction memory schedule, SafeTransaction memory execute)
    {
        uint256 delay = timelock.getMinDelay();
        if (delay >= RAISED_DELAY) revert DelayAlreadyRaised(delay);
        bytes32[] memory pending = _pendingAmong(timelock, scheduled);
        if (pending.length != 0) revert OperationsPending(pending);
        if (timelock.isOperation(operationId(timelock, salt))) revert SaltAlreadyUsed(salt);
        bytes memory raise = _raise();
        schedule = SafeTransaction({
            to: address(timelock),
            value: 0,
            data: abi.encodeCall(TimelockController.schedule, (address(timelock), 0, raise, bytes32(0), salt, delay))
        });
        execute = SafeTransaction({
            to: address(timelock),
            value: 0,
            data: abi.encodeCall(TimelockController.execute, (address(timelock), 0, raise, bytes32(0), salt))
        });
    }

    /// @notice Every operation `logs` show the Timelock scheduled, once each.
    /// @dev The Timelock's first log is its creation's, where it grants itself the admin role:
    ///      without it, the logs may start after an operation. Logs another address emitted count
    ///      for nothing.
    /// @param timelock The enforcer's Timelock.
    /// @param logs Its logs, from its creation on, as `logsOf` reads them.
    /// @return ids The operations, in the order they were first scheduled: a batch emits one
    ///         `CallScheduled` per call, all under its id.
    function scheduledOperations(TimelockController timelock, VmSafe.EthGetLogs[] memory logs)
        public
        pure
        returns (bytes32[] memory ids)
    {
        bytes32[] memory found = new bytes32[](logs.length);
        uint256 count;
        bool created;
        for (uint256 i; i < logs.length; ++i) {
            VmSafe.EthGetLogs memory log = logs[i];
            if (log.emitter != address(timelock) || log.topics.length < 2) continue;
            if (_isCreation(log, address(timelock))) {
                created = true;
            } else if (log.topics[0] == TimelockController.CallScheduled.selector && !_has(found, count, log.topics[1]))
            {
                found[count++] = log.topics[1];
            }
        }
        if (!created) revert LogsMissTheCreation(address(timelock));
        ids = new bytes32[](count);
        for (uint256 i; i < count; ++i) {
            ids[i] = found[i];
        }
    }

    /// @notice Every log `emitter` emitted from block `fromBlock` to block `toBlock`, both included,
    ///         read from the chain in queries of `LOG_SPAN` blocks.
    /// @dev `vm.eth_getLogs` asks the RPC the script runs against: the logs are the chain's.
    /// @param emitter The address whose logs are read.
    /// @param fromBlock The first block read.
    /// @param toBlock The last block read.
    /// @return logs The logs, in the chain's order.
    function logsOf(address emitter, uint256 fromBlock, uint256 toBlock)
        public
        view
        virtual
        returns (VmSafe.EthGetLogs[] memory logs)
    {
        bytes32[] memory anyTopic = new bytes32[](0);
        for (uint256 first = fromBlock; first <= toBlock; first += LOG_SPAN) {
            uint256 last = first + LOG_SPAN - 1;
            if (last > toBlock) last = toBlock;
            logs = _concat(logs, vm.eth_getLogs(first, last, emitter, anyTopic));
        }
    }

    /// @notice The id the Timelock records the raise under, read from the Timelock itself.
    /// @param timelock The enforcer's Timelock.
    /// @param salt The raise's salt.
    /// @return id The operation id of `updateDelay(RAISED_DELAY)`, with no predecessor.
    function operationId(TimelockController timelock, bytes32 salt) public pure returns (bytes32 id) {
        id = timelock.hashOperation(address(timelock), 0, _raise(), bytes32(0), salt);
    }

    /// @dev The call the Timelock makes on itself.
    function _raise() private pure returns (bytes memory) {
        return abi.encodeCall(TimelockController.updateDelay, (RAISED_DELAY));
    }

    /// @dev The operations among `ids` the Timelock neither executed nor cancelled.
    function _pendingAmong(TimelockController timelock, bytes32[] memory ids)
        private
        view
        returns (bytes32[] memory pending)
    {
        bytes32[] memory found = new bytes32[](ids.length);
        uint256 count;
        for (uint256 i; i < ids.length; ++i) {
            if (timelock.isOperationPending(ids[i])) found[count++] = ids[i];
        }
        pending = new bytes32[](count);
        for (uint256 i; i < count; ++i) {
            pending[i] = found[i];
        }
    }

    /// @dev Whether `log` is the Timelock's grant of the admin role to itself, which its creation
    ///      emits first. AccessControl's admin role is 0.
    function _isCreation(VmSafe.EthGetLogs memory log, address timelock) private pure returns (bool) {
        return log.topics.length == 4 && log.topics[0] == IAccessControl.RoleGranted.selector
            && log.topics[1] == bytes32(0) && log.topics[2] == bytes32(uint256(uint160(timelock)));
    }

    /// @dev Whether `id` is among the first `count` entries of `ids`.
    function _has(bytes32[] memory ids, uint256 count, bytes32 id) private pure returns (bool) {
        for (uint256 i; i < count; ++i) {
            if (ids[i] == id) return true;
        }
        return false;
    }

    /// @dev `a`, then `b`.
    function _concat(VmSafe.EthGetLogs[] memory a, VmSafe.EthGetLogs[] memory b)
        private
        pure
        returns (VmSafe.EthGetLogs[] memory logs)
    {
        logs = new VmSafe.EthGetLogs[](a.length + b.length);
        for (uint256 i; i < a.length; ++i) {
            logs[i] = a[i];
        }
        for (uint256 i; i < b.length; ++i) {
            logs[a.length + i] = b[i];
        }
    }
}
