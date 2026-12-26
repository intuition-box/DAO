// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {RaiseUpgradeDelay} from "../../script/RaiseUpgradeDelay.s.sol";

/// @notice `RaiseUpgradeDelay.logsOf` against Intuition mainnet 1155 (spec ADR 0141): it reads an
///         address's logs in queries of `LOG_SPAN` blocks and returns each log once, wherever a
///         query ends. The address is the DAO's Safe, whose only log up to block 12848864 is its
///         `SafeSetup`, at block 12842674 (read with `cast logs` on rpc.intuition.systems,
///         2026-12-22). Runs only when `INTUITION_MAINNET_RPC` is set.
contract RaiseUpgradeDelayForkTest is Test {
    address internal constant SAFE = 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658;
    uint256 internal constant SETUP_BLOCK = 12_842_674;
    uint256 internal constant LAST_BLOCK = 12_848_864;
    /// keccak256("SafeSetup(address,address[],uint256,address,address)")
    bytes32 internal constant SAFE_SETUP = 0x141df868a6331af528e38c83b7aa03edc19be66e37ae67f9285bf4f8e3c6a1a8;

    RaiseUpgradeDelay internal raiser;
    uint256 internal span;

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, LAST_BLOCK);
        assertEq(block.chainid, 1155, "not Intuition mainnet");
        raiser = new RaiseUpgradeDelay();
        span = raiser.LOG_SPAN();
    }

    function _assertTheSafeSetupOnly(VmSafe.EthGetLogs[] memory logs) internal pure {
        assertEq(logs.length, 1, "one log");
        assertEq(logs[0].emitter, SAFE);
        assertEq(logs[0].topics[0], SAFE_SETUP);
        assertEq(logs[0].blockNumber, SETUP_BLOCK);
    }

    /// The log is on the last block of the first query.
    function test_LogsOf_ReadsALogOnTheLastBlockOfAQuery() public view {
        _assertTheSafeSetupOnly(raiser.logsOf(SAFE, SETUP_BLOCK - span + 1, LAST_BLOCK));
    }

    /// The log is on the first block of the second query.
    function test_LogsOf_ReadsALogOnTheFirstBlockOfAQuery() public view {
        _assertTheSafeSetupOnly(raiser.logsOf(SAFE, SETUP_BLOCK - span, LAST_BLOCK));
    }

    function test_LogsOf_ReadsASingleBlock() public view {
        _assertTheSafeSetupOnly(raiser.logsOf(SAFE, SETUP_BLOCK, SETUP_BLOCK));
    }

    /// The blocks around the log hold none of the Safe's logs.
    function test_LogsOf_ReadsNothingWhereTheAddressEmittedNothing() public view {
        assertEq(raiser.logsOf(SAFE, SETUP_BLOCK - span, SETUP_BLOCK - 1).length, 0);
        assertEq(raiser.logsOf(SAFE, SETUP_BLOCK + 1, LAST_BLOCK).length, 0);
    }
}
