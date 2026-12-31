// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";

import {DeployQuestVoteEnforcer} from "../script/DeployQuestVoteEnforcer.s.sol";
import {RaiseUpgradeDelay} from "../script/RaiseUpgradeDelay.s.sol";
import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";
import {QuestVoteEnforcerV2Mock} from "./mocks/QuestVoteEnforcerV2Mock.sol";
import {EnforcerProxy} from "./utils/EnforcerProxy.sol";

/// @notice `RaiseUpgradeDelay` served the logs a test recorded in place of the chain's, and only for
///         the query `run` must send.
contract RaiseUpgradeDelayHarness is RaiseUpgradeDelay {
    /// @notice `run` asked for other logs than the test serves.
    error UnexpectedQuery(address emitter, uint256 fromBlock, uint256 toBlock);

    bytes internal served;
    address internal servedEmitter;
    uint256 internal servedFrom;
    uint256 internal servedTo;

    /// @notice Serves `logs` to the query for `emitter`'s logs from `fromBlock` to `toBlock`.
    /// @param logs The logs to serve, as `vm.eth_getLogs` returns them.
    /// @param emitter The address the query must name.
    /// @param fromBlock The first block it must name.
    /// @param toBlock The last block it must name.
    function serve(VmSafe.EthGetLogs[] memory logs, address emitter, uint256 fromBlock, uint256 toBlock) external {
        served = abi.encode(logs);
        servedEmitter = emitter;
        servedFrom = fromBlock;
        servedTo = toBlock;
    }

    /// @notice The logs `serve` recorded, for its query only.
    /// @param emitter The address whose logs are asked.
    /// @param fromBlock The first block asked.
    /// @param toBlock The last block asked.
    /// @return logs The logs served.
    function logsOf(address emitter, uint256 fromBlock, uint256 toBlock)
        public
        view
        override
        returns (VmSafe.EthGetLogs[] memory logs)
    {
        if (emitter != servedEmitter || fromBlock != servedFrom || toBlock != servedTo) {
            revert UnexpectedQuery(emitter, fromBlock, toBlock);
        }
        logs = abi.decode(served, (VmSafe.EthGetLogs[]));
    }
}

/// @notice The raise of the upgrade delay from the launch's 0 to 7 days (spec ADRs 0132, 0141): the
///         two transactions `RaiseUpgradeDelay` prints, and its refusal while an operation the Safe
///         scheduled before the raise is still pending, since that operation keeps the delay it was
///         scheduled with. The Timelock is the launch's, as the deploy script creates it, and its
///         logs are recorded from its creation on, as `vm.eth_getLogs` returns them.
contract RaiseUpgradeDelayTest is Test {
    MockMultiVault internal vault;
    TimelockController internal timelock;
    QuestVoteEnforcer internal implementation;
    QuestVoteEnforcer internal enforcer;
    QuestVoteEnforcerV2Mock internal v2;
    RaiseUpgradeDelay internal raiser;
    address internal safe = makeAddr("safe");
    uint256 internal creationBlock;
    /// The Timelock's logs read so far, ABI-encoded as `VmSafe.EthGetLogs[]`.
    bytes internal timelockLogs;

    function setUp() public {
        // A real clock: at Foundry's default timestamp of 1, an operation scheduled with no delay
        // gets the Timelock's done timestamp (1) and reads as done.
        vm.warp(1_765_152_000);
        raiser = new RaiseUpgradeDelay();
        v2 = new QuestVoteEnforcerV2Mock();
        vault = new MockMultiVault();
        bytes32 dao = keccak256("(DAO, of, intuition.box)");
        bytes32 collection = keccak256("Intuition.box Quest");
        vault.setTermCreated(dao, true);
        vault.setTermCreated(collection, true);
        vault.setTermCreated(keccak256("is domain of"), true);
        vault.setTermCreated(keccak256("best of"), true);
        vault.setTermCreated(keccak256("is subdomain of"), true);
        vault.setTermCreated(keccak256("starts_on"), true);
        vault.setTermCreated(keccak256("ends_on"), true);
        address manager = makeAddr("delegationManager");
        // `initialize` requires code at the DelegationManager (ADR 0122).
        vm.etch(manager, hex"00");
        address[] memory safes = new address[](1);
        safes[0] = safe;
        uint256 launchDelay = new DeployQuestVoteEnforcer().UPGRADE_DELAY();
        vm.recordLogs();
        timelock = new TimelockController(launchDelay, safes, safes, address(0));
        creationBlock = block.number;
        timelockLogs = abi.encode(new VmSafe.EthGetLogs[](0));
        address[] memory admins = new address[](1);
        admins[0] = makeAddr("questAdmin");
        implementation = new QuestVoteEnforcer();
        enforcer = EnforcerProxy.deploy(
            implementation,
            QuestVoteEnforcer.Config({
                multiVault: IMultiVault(address(vault)),
                delegationManager: IDelegationManager(manager),
                daoId: dao,
                collectionId: collection,
                bestOfId: keccak256("best of"),
                subdomainOfId: keccak256("is subdomain of"),
                isDomainOfId: keccak256("is domain of"),
                startsOnId: keccak256("starts_on"),
                endsOnId: keccak256("ends_on"),
                delegateOpens: 3 days,
                delegateCloses: 1 days
            }),
            safe,
            address(timelock),
            safe,
            admins
        );
    }

    ////////////////////////////// Fixtures //////////////////////////////

    /// `emitter`'s logs among `recorded`, as a query for its address returns them.
    function _asQueried(VmSafe.Log[] memory recorded, address emitter)
        internal
        view
        returns (VmSafe.EthGetLogs[] memory logs)
    {
        uint256 count;
        for (uint256 i; i < recorded.length; ++i) {
            if (recorded[i].emitter == emitter) ++count;
        }
        logs = new VmSafe.EthGetLogs[](count);
        uint256 next;
        for (uint256 i; i < recorded.length; ++i) {
            if (recorded[i].emitter != emitter) continue;
            logs[next] = VmSafe.EthGetLogs({
                emitter: emitter,
                topics: recorded[i].topics,
                data: recorded[i].data,
                blockHash: bytes32(0),
                blockNumber: uint64(block.number),
                transactionHash: bytes32(0),
                transactionIndex: 0,
                logIndex: next,
                removed: false
            });
            ++next;
        }
    }

    function _concat(VmSafe.EthGetLogs[] memory a, VmSafe.EthGetLogs[] memory b)
        internal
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

    /// Every log the Timelock emitted since its creation.
    function _logs() internal returns (VmSafe.EthGetLogs[] memory logs) {
        logs = _concat(
            abi.decode(timelockLogs, (VmSafe.EthGetLogs[])), _asQueried(vm.getRecordedLogs(), address(timelock))
        );
        timelockLogs = abi.encode(logs);
    }

    /// The operations the script reads in the Timelock's logs.
    function _scheduled() internal returns (bytes32[] memory) {
        return raiser.scheduledOperations(timelock, _logs());
    }

    /// The two transactions the script prints for `salt`.
    function _raise(bytes32 salt)
        internal
        returns (RaiseUpgradeDelay.SafeTransaction memory schedule, RaiseUpgradeDelay.SafeTransaction memory execute)
    {
        bytes32[] memory scheduled = _scheduled();
        return raiser.transactions(timelock, scheduled, salt);
    }

    /// The Safe sends one of the transactions the script prints.
    function _send(RaiseUpgradeDelay.SafeTransaction memory transaction) internal {
        vm.prank(safe);
        Address.functionCallWithValue(transaction.to, transaction.data, transaction.value);
    }

    /// The Safe sends the two transactions back to back.
    function _raiseNow(bytes32 salt) internal {
        (RaiseUpgradeDelay.SafeTransaction memory schedule, RaiseUpgradeDelay.SafeTransaction memory execute) =
            _raise(salt);
        _send(schedule);
        _send(execute);
    }

    /// The Safe schedules `data` on `target` with no delay, the launch's, and executes nothing.
    function _queue(address target, bytes memory data, bytes32 salt) internal returns (bytes32 id) {
        vm.prank(safe);
        timelock.schedule(target, 0, data, bytes32(0), salt, 0);
        id = timelock.hashOperation(target, 0, data, bytes32(0), salt);
    }

    function _upgradeData() internal view returns (bytes memory) {
        return abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (address(v2), ""));
    }

    function _lowerData(uint256 delay) internal pure returns (bytes memory) {
        return abi.encodeCall(TimelockController.updateDelay, (delay));
    }

    function _implementationOf(address proxy) internal view returns (address) {
        return address(uint160(uint256(vm.load(proxy, ERC1967Utils.IMPLEMENTATION_SLOT))));
    }

    /// The Timelock's `expectedStates` bitmap for an execution: the operation must be ready.
    function _readyBitmap() internal pure returns (bytes32) {
        return bytes32(2 ** uint256(TimelockController.OperationState.Ready));
    }

    function _pending(bytes32 id) internal pure returns (bytes memory) {
        bytes32[] memory ids = new bytes32[](1);
        ids[0] = id;
        return abi.encodeWithSelector(RaiseUpgradeDelay.OperationsPending.selector, ids);
    }

    ////////////////////////////// The raise //////////////////////////////

    /// The two transactions, sent back to back, raise the delay to 7 days; from then on an upgrade
    /// waits the 7 days.
    function test_Raise_SetsSevenDaysThenAnUpgradeWaitsThem() public {
        assertEq(timelock.getMinDelay(), 0);
        (RaiseUpgradeDelay.SafeTransaction memory schedule, RaiseUpgradeDelay.SafeTransaction memory execute) =
            _raise(bytes32(0));
        bytes32 raise = raiser.operationId(timelock, bytes32(0));
        _send(schedule);
        assertTrue(timelock.isOperationReady(raise), "the raise waits");
        _send(execute);
        assertTrue(timelock.isOperationDone(raise));
        assertEq(timelock.getMinDelay(), 7 days);

        bytes memory data = _upgradeData();
        vm.expectRevert(abi.encodeWithSelector(TimelockController.TimelockInsufficientDelay.selector, 0, 7 days));
        vm.prank(safe);
        timelock.schedule(address(enforcer), 0, data, bytes32(0), bytes32(0), 0);
        vm.prank(safe);
        timelock.schedule(address(enforcer), 0, data, bytes32(0), bytes32(0), 7 days);
        bytes32 upgrade = timelock.hashOperation(address(enforcer), 0, data, bytes32(0), bytes32(0));
        vm.warp(block.timestamp + 7 days - 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                TimelockController.TimelockUnexpectedOperationState.selector, upgrade, _readyBitmap()
            )
        );
        vm.prank(safe);
        timelock.execute(address(enforcer), 0, data, bytes32(0), bytes32(0));
        vm.warp(block.timestamp + 1);
        vm.prank(safe);
        timelock.execute(address(enforcer), 0, data, bytes32(0), bytes32(0));
        assertEq(_implementationOf(address(enforcer)), address(v2));
    }

    /// Each transaction names the Timelock, sends no TRUST and carries the Timelock's own encoding of
    /// the raise, under the salt given.
    function test_Raise_TheTwoTransactionsCallTheTimelockWithNoValue() public {
        bytes32 salt = keccak256("raise");
        (RaiseUpgradeDelay.SafeTransaction memory schedule, RaiseUpgradeDelay.SafeTransaction memory execute) =
            _raise(salt);
        bytes memory raise = abi.encodeCall(TimelockController.updateDelay, (7 days));
        assertEq(schedule.to, address(timelock));
        assertEq(execute.to, address(timelock));
        assertEq(schedule.value + execute.value, 0);
        assertEq(
            schedule.data,
            abi.encodeCall(TimelockController.schedule, (address(timelock), 0, raise, bytes32(0), salt, 0))
        );
        assertEq(
            execute.data, abi.encodeCall(TimelockController.execute, (address(timelock), 0, raise, bytes32(0), salt))
        );
        assertEq(
            raiser.operationId(timelock, salt), timelock.hashOperation(address(timelock), 0, raise, bytes32(0), salt)
        );
    }

    /// `run` reads the Timelock, its creation block and the salt from the environment, asks for the
    /// Timelock's logs from that block to the current one, and prints what `transactions` returns.
    function test_Run_ReadsTheTimelockItsCreationBlockAndTheSaltFromTheEnvironment() public {
        vm.roll(block.number + 100);
        bytes32 salt = keccak256("raise");
        VmSafe.EthGetLogs[] memory logs = _logs();
        RaiseUpgradeDelayHarness harness = new RaiseUpgradeDelayHarness();
        harness.serve(logs, address(timelock), creationBlock, block.number);
        vm.setEnv("TIMELOCK_ADDRESS", vm.toString(address(timelock)));
        vm.setEnv("TIMELOCK_DEPLOYMENT_BLOCK", vm.toString(creationBlock));
        vm.setEnv("RAISE_SALT", vm.toString(salt));
        (RaiseUpgradeDelay.SafeTransaction memory schedule, RaiseUpgradeDelay.SafeTransaction memory execute) =
            harness.run();
        (RaiseUpgradeDelay.SafeTransaction memory expectedSchedule, RaiseUpgradeDelay.SafeTransaction memory expected) =
            raiser.transactions(timelock, raiser.scheduledOperations(timelock, logs), salt);
        assertEq(abi.encode(schedule), abi.encode(expectedSchedule));
        assertEq(abi.encode(execute), abi.encode(expected));
    }

    /// Once the delay is 7 days, the script prints no raise.
    function test_RevertWhen_TheDelayIsAlreadyRaised() public {
        _raiseNow(bytes32(0));
        bytes32[] memory scheduled = _scheduled();
        vm.expectRevert(abi.encodeWithSelector(RaiseUpgradeDelay.DelayAlreadyRaised.selector, 7 days));
        raiser.transactions(timelock, scheduled, bytes32(0));
    }

    ////////////////////////////// An operation left pending (ADR 0141) //////////////////////////////

    /// An upgrade the Safe scheduled at the launch's delay and never executed would land at once
    /// after the raise: the script refuses and names it.
    function test_RevertWhen_AnUpgradeScheduledBeforeTheRaiseIsPending() public {
        bytes32 upgrade = _queue(address(enforcer), _upgradeData(), keccak256("left pending"));
        vm.warp(block.timestamp + 30 days);
        bytes32[] memory scheduled = _scheduled();
        vm.expectRevert(_pending(upgrade));
        raiser.transactions(timelock, scheduled, bytes32(0));
    }

    /// The same for a pending `updateDelay(0)`, which would bring the delay back to 0 at once.
    function test_RevertWhen_ALoweringOfTheDelayScheduledBeforeTheRaiseIsPending() public {
        bytes32 lowering = _queue(address(timelock), _lowerData(0), keccak256("lowering"));
        bytes32[] memory scheduled = _scheduled();
        vm.expectRevert(_pending(lowering));
        raiser.transactions(timelock, scheduled, bytes32(0));
    }

    /// An upgrade the Safe scheduled with a delay of its own, one day, waits for its timestamp and is
    /// not ready yet; it keeps its one day after the raise, so the script refuses it all the same.
    function test_RevertWhen_AnUpgradeWaitsADayWhenTheRaiseIsPrinted() public {
        bytes memory data = _upgradeData();
        vm.prank(safe);
        timelock.schedule(address(enforcer), 0, data, bytes32(0), keccak256("a day"), 1 days);
        bytes32 upgrade = timelock.hashOperation(address(enforcer), 0, data, bytes32(0), keccak256("a day"));
        assertTrue(timelock.isOperationPending(upgrade));
        assertFalse(timelock.isOperationReady(upgrade), "the upgrade is ready");
        bytes32[] memory scheduled = _scheduled();
        vm.expectRevert(_pending(upgrade));
        raiser.transactions(timelock, scheduled, bytes32(0));
    }

    /// A raise whose schedule was sent and whose execution was not is itself pending: the Safe
    /// cancels it, or executes it, before the script prints a raise again.
    function test_RevertWhen_TheRaiseIsHalfSent() public {
        (RaiseUpgradeDelay.SafeTransaction memory schedule,) = _raise(bytes32(0));
        _send(schedule);
        bytes32[] memory scheduled = _scheduled();
        vm.expectRevert(_pending(raiser.operationId(timelock, bytes32(0))));
        raiser.transactions(timelock, scheduled, bytes32(0));
    }

    /// The refusal lists every pending operation once, in the order the Safe scheduled them: a
    /// batch emits one `CallScheduled` per call under one id, and an executed or cancelled
    /// operation is not pending.
    function test_RevertWhen_SeveralArePending_EachIsListedOnce() public {
        bytes memory upgrade = _upgradeData();
        _queue(address(enforcer), upgrade, bytes32(0));
        vm.prank(safe);
        timelock.execute(address(enforcer), 0, upgrade, bytes32(0), bytes32(0));

        address[] memory targets = new address[](2);
        targets[0] = address(timelock);
        targets[1] = address(timelock);
        uint256[] memory values = new uint256[](2);
        bytes[] memory payloads = new bytes[](2);
        payloads[0] = _lowerData(1);
        payloads[1] = _lowerData(2);
        vm.prank(safe);
        timelock.scheduleBatch(targets, values, payloads, bytes32(0), bytes32(0), 0);
        bytes32 batch = timelock.hashOperationBatch(targets, values, payloads, bytes32(0), bytes32(0));

        bytes32 cancelled = _queue(address(timelock), _lowerData(3), bytes32(0));
        vm.prank(safe);
        timelock.cancel(cancelled);
        bytes32 single = _queue(address(timelock), _lowerData(0), bytes32(0));

        bytes32[] memory pending = new bytes32[](2);
        pending[0] = batch;
        pending[1] = single;
        bytes32[] memory scheduled = _scheduled();
        vm.expectRevert(abi.encodeWithSelector(RaiseUpgradeDelay.OperationsPending.selector, pending));
        raiser.transactions(timelock, scheduled, bytes32(0));
    }

    /// Once the Safe cancelled the pending upgrade, the script prints the raise, and the cancelled
    /// upgrade never runs: scheduled again, it waits the 7 days.
    function test_Raise_PassesOnceThePendingUpgradeIsCancelled() public {
        bytes memory data = _upgradeData();
        bytes32 upgrade = _queue(address(enforcer), data, keccak256("left pending"));
        vm.prank(safe);
        timelock.cancel(upgrade);
        _raiseNow(bytes32(0));
        assertEq(timelock.getMinDelay(), 7 days);
        vm.expectRevert(
            abi.encodeWithSelector(
                TimelockController.TimelockUnexpectedOperationState.selector, upgrade, _readyBitmap()
            )
        );
        vm.prank(safe);
        timelock.execute(address(enforcer), 0, data, bytes32(0), keccak256("left pending"));
        vm.expectRevert(abi.encodeWithSelector(TimelockController.TimelockInsufficientDelay.selector, 0, 7 days));
        vm.prank(safe);
        timelock.schedule(address(enforcer), 0, data, bytes32(0), keccak256("left pending"), 0);
        assertEq(_implementationOf(address(enforcer)), address(implementation));
    }

    /// An upgrade the Safe scheduled and executed at the launch's delay is done, not pending.
    function test_Raise_PassesOnceThePendingUpgradeIsExecuted() public {
        bytes memory data = _upgradeData();
        _queue(address(enforcer), data, bytes32(0));
        vm.prank(safe);
        timelock.execute(address(enforcer), 0, data, bytes32(0), bytes32(0));
        _raiseNow(bytes32(0));
        assertEq(timelock.getMinDelay(), 7 days);
        assertEq(_implementationOf(address(enforcer)), address(v2));
    }

    ////////////////////////////// The logs the script reads //////////////////////////////

    /// Logs read from a block after the Timelock's creation may miss an operation: the script
    /// refuses them, even when they hold a later grant of the admin role, here to another account.
    function test_RevertWhen_TheLogsStartAfterTheTimelocksCreation() public {
        // The creation's logs, which a query from a later block does not return.
        vm.getRecordedLogs();
        bytes memory grant = abi.encodeCall(IAccessControl.grantRole, (bytes32(0), makeAddr("anotherAdmin")));
        _queue(address(timelock), grant, bytes32(0));
        vm.prank(safe);
        timelock.execute(address(timelock), 0, grant, bytes32(0), bytes32(0));
        _queue(address(enforcer), _upgradeData(), bytes32(0));
        VmSafe.EthGetLogs[] memory later = _asQueried(vm.getRecordedLogs(), address(timelock));
        vm.expectRevert(abi.encodeWithSelector(RaiseUpgradeDelay.LogsMissTheCreation.selector, address(timelock)));
        raiser.scheduledOperations(timelock, later);
    }

    /// Another contract's logs count for nothing, even one naming the Timelock: here another
    /// Timelock, which grants the admin role to the DAO's at its creation, with a pending operation.
    function test_Raise_ReadsOnlyTheTimelocksOwnLogs() public {
        address[] memory safes = new address[](1);
        safes[0] = safe;
        TimelockController other = new TimelockController(0, safes, safes, address(timelock));
        vm.prank(safe);
        other.schedule(address(enforcer), 0, _upgradeData(), bytes32(0), bytes32(0), 0);
        VmSafe.Log[] memory recorded = vm.getRecordedLogs();
        VmSafe.EthGetLogs[] memory ours = _asQueried(recorded, address(timelock));
        VmSafe.EthGetLogs[] memory theirs = _asQueried(recorded, address(other));

        assertEq(raiser.scheduledOperations(timelock, _concat(ours, theirs)).length, 0);
        vm.expectRevert(abi.encodeWithSelector(RaiseUpgradeDelay.LogsMissTheCreation.selector, address(timelock)));
        raiser.scheduledOperations(timelock, theirs);
    }

    ////////////////////////////// The salt //////////////////////////////

    /// After a raise and a later lowering, which waits the 7 days, a second raise needs another
    /// salt: the first raise's id is done for good.
    function test_RevertWhen_TheSaltNamesAnEarlierRaise() public {
        _raiseNow(bytes32(0));
        bytes memory lowering = _lowerData(0);
        vm.prank(safe);
        timelock.schedule(address(timelock), 0, lowering, bytes32(0), bytes32(0), 7 days);
        vm.warp(block.timestamp + 7 days);
        vm.prank(safe);
        timelock.execute(address(timelock), 0, lowering, bytes32(0), bytes32(0));
        assertEq(timelock.getMinDelay(), 0);

        bytes32[] memory scheduled = _scheduled();
        vm.expectRevert(abi.encodeWithSelector(RaiseUpgradeDelay.SaltAlreadyUsed.selector, bytes32(0)));
        raiser.transactions(timelock, scheduled, bytes32(0));

        _raiseNow(keccak256("second raise"));
        assertEq(timelock.getMinDelay(), 7 days);
    }
}
