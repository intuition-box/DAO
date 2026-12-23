// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

import {ReferenceEnforcerV1, ReferenceEnforcerV2} from "./mocks/ReferenceEnforcer.sol";

/// @notice Reference tests for the proxy review note (`spec/brainstorm/enforcer-proxy-review-2026-12-20.md`),
///         covering 4 of the 6 bullets of its Tests section against a minimal upgradeable stand-in
///         (`test/mocks/ReferenceEnforcer.sol`). Bullets 1 (a pre-upgrade delegation still votes)
///         and 6 (semantic diff) need the real implementation. The real contract's layout test
///         needs its own slot constants or a `forge inspect` snapshot (the mock's slots are not
///         `QuestVoteEnforcer`'s OZ layout).
contract UpgradeReferenceTest is Test {
    ReferenceEnforcerV1 internal v1;
    ReferenceEnforcerV2 internal v2;
    ERC1967Proxy internal proxy;

    address internal timelock = makeAddr("timelock");
    address internal stranger = makeAddr("stranger");
    address internal manager = makeAddr("delegationManager");

    bytes32 internal constant HASH = keccak256("delegation hash");
    bytes32 internal constant QUEST = keccak256("quest fixture");
    bytes32 internal constant OTHER_QUEST = keccak256("other quest fixture");

    /// The pinned layout: `timelock` at slot 0, the `used` mapping at slot 1 (OZ 5 keeps its own
    /// state in ERC-7201 namespaces, so custom variables start at slot 0).
    uint256 internal constant SLOT_TIMELOCK = 0;
    uint256 internal constant SLOT_USED = 1;

    function setUp() public {
        v1 = new ReferenceEnforcerV1();
        v2 = new ReferenceEnforcerV2();
        proxy = new ERC1967Proxy(address(v1), abi.encodeCall(ReferenceEnforcerV1.initialize, (timelock)));
    }

    function _enforcerV1() internal view returns (ReferenceEnforcerV1) {
        return ReferenceEnforcerV1(address(proxy));
    }

    function _enforcerV2() internal view returns (ReferenceEnforcerV2) {
        return ReferenceEnforcerV2(address(proxy));
    }

    /// ADR Tests: "An upgrade from anyone but the Timelock reverts." And: by the Timelock it
    /// passes — the new implementation is live and its new function works.
    function test_Upgrade_OnlyByTheTimelock() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(ReferenceEnforcerV1.NotTimelock.selector, stranger));
        _enforcerV1().upgradeToAndCall(address(v2), "");

        vm.prank(timelock);
        _enforcerV1().upgradeToAndCall(address(v2), "");

        // V2 is live through the same proxy address: its added function exists.
        vm.prank(stranger);
        _enforcerV2().addExtraVote(3);
        assertEq(_enforcerV2().extraVotes(stranger), 3);
    }

    /// ADR Tests: "`initialize` cannot run twice, on the proxy or the implementation."
    function test_RevertWhen_InitializeRunsTwiceOnTheProxy() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        _enforcerV1().initialize(stranger);
    }

    function test_RevertWhen_InitializeOnTheImplementation() public {
        // The constructor disabled initializers on the implementation.
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        v1.initialize(timelock);
    }

    /// ADR Tests: "`_used` survives the upgrade; a quest already used stays used." The flag,
    /// written under V1, is still enforced under V2 at the same key; a re-mark still reverts;
    /// a different quest is fresh.
    function test_UsedFlag_SurvivesTheUpgrade() public {
        vm.prank(manager);
        _enforcerV1().markUsed(HASH, QUEST);
        assertTrue(_enforcerV1().isUsed(manager, HASH, QUEST));

        vm.prank(timelock);
        _enforcerV1().upgradeToAndCall(address(v2), "");

        assertTrue(_enforcerV2().isUsed(manager, HASH, QUEST), "flag lost across the upgrade");
        vm.prank(manager);
        vm.expectRevert(abi.encodeWithSelector(ReferenceEnforcerV2.AlreadyUsed.selector, manager, HASH, QUEST));
        _enforcerV2().markUsed(HASH, QUEST);
        assertFalse(_enforcerV2().isUsed(manager, HASH, OTHER_QUEST), "other quest not fresh");
    }

    /// ADR Tests: "Storage layout is compatible between versions." The raw slots are pinned:
    /// `timelock` at slot 0 and the `used` value slot (computed from the mapping's base slot 1)
    /// read the same before and after the upgrade. A layout change moves these reads and fails.
    function test_StorageLayout_SlotsPinnedAcrossVersions() public {
        assertEq(address(uint160(uint256(vm.load(address(proxy), bytes32(SLOT_TIMELOCK))))), timelock);

        vm.prank(manager);
        _enforcerV1().markUsed(HASH, QUEST);
        bytes32 usedSlot =
            keccak256(abi.encode(QUEST, keccak256(abi.encode(HASH, keccak256(abi.encode(manager, SLOT_USED))))));
        assertEq(uint256(vm.load(address(proxy), usedSlot)), 1);

        vm.prank(timelock);
        _enforcerV1().upgradeToAndCall(address(v2), "");

        assertEq(address(uint160(uint256(vm.load(address(proxy), bytes32(SLOT_TIMELOCK))))), timelock);
        assertEq(uint256(vm.load(address(proxy), usedSlot)), 1, "used flag moved across the upgrade");
    }
}
