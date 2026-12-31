// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {ModeLib, ModeCode} from "@erc7579/lib/ModeLib.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {IERC1967} from "@openzeppelin/contracts/interfaces/IERC1967.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";

import {DeployQuestVoteEnforcer} from "../script/DeployQuestVoteEnforcer.s.sol";
import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";
import {QuestVoteEnforcerV2Mock} from "./mocks/QuestVoteEnforcerV2Mock.sol";
import {EnforcerProxy} from "./utils/EnforcerProxy.sol";

/// @notice An implementation whose `proxiableUUID` names another slot than ERC-1967's.
contract WrongSlotImplementation {
    /// @notice The slot this implementation claims to use.
    /// @return slot_ Not the ERC-1967 implementation slot.
    function proxiableUUID() external pure returns (bytes32 slot_) {
        slot_ = bytes32(uint256(1));
    }
}

/// @notice Upgrades of `QuestVoteEnforcer` through a real OpenZeppelin `TimelockController`, its
///         Safe as the only proposer and executor (spec ADRs 0110, 0115, 0119): who may upgrade,
///         when, to what, and what survives an upgrade. The tests run at the 7 days the Safe
///         raises the delay to, except the launch's, which start at the deploy script's delay of
///         0 (spec ADR 0132); `RaiseUpgradeDelay.t.sol` tests the raise. Votes are driven as the
///         DelegationManager drives them, against `MockMultiVault`.
contract QuestVoteEnforcerUpgradeTest is Test {
    /// The delay once the Safe raised it (spec ADR 0132).
    uint256 internal constant DELAY = 7 days;
    uint256 internal constant CURVE_ID = 1;
    uint256 internal constant STAKE = 1e16;
    uint256 internal constant CAP = 1 ether;
    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    uint256 internal constant START = 1_765_152_000;
    /// A long session, so the window stays open across the 7-day delay.
    uint256 internal constant END = START + 30 days;
    bytes32 internal constant HASH = keccak256("delegation signed before the upgrade");
    bytes32 internal constant OTHER_HASH = keccak256("another delegation signed before the upgrade");

    MockMultiVault internal vault;
    TimelockController internal timelock;
    QuestVoteEnforcer internal implementation;
    QuestVoteEnforcer internal enforcer;
    QuestVoteEnforcerV2Mock internal v2;

    address internal safe = makeAddr("safe");
    address internal enforcerOwner = makeAddr("enforcerOwner");
    address internal admin = makeAddr("questAdmin");
    address internal manager = makeAddr("delegationManager");
    address internal wallet = makeAddr("ownerWallet");
    address internal delegate = makeAddr("delegateWallet");

    bytes32 internal dao = keccak256("(DAO, of, intuition.box)");
    bytes32 internal collection = keccak256("Intuition.box Quest");
    bytes32 internal bestOf = keccak256("best of");
    bytes32 internal subdomainOf = keccak256("is subdomain of");
    bytes32 internal isDomainOf = keccak256("is domain of");
    bytes32 internal startsOn = keccak256("starts_on");
    bytes32 internal endsOn = keccak256("ends_on");
    bytes32 internal quest = keccak256("quest fixture");
    bytes32 internal entry = keccak256("entry fixture");
    bytes32 internal entryTriple;

    function setUp() public {
        vault = new MockMultiVault();
        vault.setTermCreated(dao, true);
        vault.setTermCreated(collection, true);
        vault.setTermCreated(isDomainOf, true);
        vault.setTermCreated(bestOf, true);
        vault.setTermCreated(subdomainOf, true);
        vault.setTermCreated(startsOn, true);
        vault.setTermCreated(endsOn, true);
        // The quest's path to the DAO, both links held by the admin (spec ADRs 0150, 0154).
        _hold(vault.calculateTripleId(quest, subdomainOf, collection));
        _hold(vault.calculateTripleId(collection, isDomainOf, dao));
        entryTriple = vault.calculateTripleId(entry, bestOf, quest);
        _date(startsOn, START);
        _date(endsOn, END);

        address[] memory safes = new address[](1);
        safes[0] = safe;
        timelock = new TimelockController(DELAY, safes, safes, address(0));
        address[] memory admins = new address[](1);
        admins[0] = admin;
        // `initialize` requires code at the DelegationManager (ADR 0122).
        vm.etch(manager, hex"00");
        implementation = new QuestVoteEnforcer();
        enforcer = EnforcerProxy.deploy(implementation, _config(), enforcerOwner, address(timelock), safe, admins);
        v2 = new QuestVoteEnforcerV2Mock();
        vm.warp(START + OPENS);
    }

    ////////////////////////////// Fixtures //////////////////////////////

    function _config() internal view returns (QuestVoteEnforcer.Config memory) {
        return QuestVoteEnforcer.Config({
            multiVault: IMultiVault(address(vault)),
            delegationManager: IDelegationManager(manager),
            daoId: dao,
            collectionId: collection,
            bestOfId: bestOf,
            subdomainOfId: subdomainOf,
            isDomainOfId: isDomainOf,
            startsOnId: startsOn,
            endsOnId: endsOn,
            delegateOpens: OPENS,
            delegateCloses: CLOSES
        });
    }

    /// A link of the tree, created as a positive triple and held by the admin on the default curve.
    function _hold(bytes32 link) internal {
        vault.setTermCreated(link, true);
        vault.setVaultType(link, 1);
        vault.setShares(admin, link, CURVE_ID, 1);
    }

    /// `(quest, predicate, "<timestamp>")`, created and held by the admin on the default curve.
    function _date(bytes32 predicate, uint256 timestamp) internal {
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(timestamp)));
        vault.setTermCreated(atom, true);
        bytes32 triple = vault.calculateTripleId(quest, predicate, atom);
        vault.setTermCreated(triple, true);
        vault.setVaultType(triple, 1);
        vault.setShares(admin, triple, CURVE_ID, 1);
    }

    /// The args of a vote on `quest`, with its path up to the DAO, each hop the admin's (spec ADR 0154).
    function _args() internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry;
        bytes32[] memory path = new bytes32[](2);
        path[0] = collection;
        path[1] = dao;
        address[] memory hopAdmins = new address[](2);
        hopAdmins[0] = admin;
        hopAdmins[1] = admin;
        return abi.encode(
            QuestVoteEnforcer.Args({
                sessionId: quest,
                entryIds: entries,
                startsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(START)), admin: admin}),
                endsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(END)), admin: admin}),
                path: path,
                hopAdmins: hopAdmins,
                proofs: new bytes32[][](0)
            })
        );
    }

    function _deposit(address target) internal view returns (bytes memory) {
        return abi.encodePacked(target, STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, entryTriple, CURVE_ID, 0)));
    }

    /// A delegation's terms on the collection, in the only layout the enforcer reads, at depth 5
    /// (spec ADR 0186).
    function _terms() internal view returns (bytes memory) {
        return abi.encode(wallet, collection, CAP, address(0), bytes32(0), uint256(5), bytes32(0));
    }

    /// A delegate's vote on `quest` under the collection delegation `hash`, run on `target` as the
    /// DelegationManager runs it.
    function _voteOn(QuestVoteEnforcer target, bytes32 hash) internal {
        vm.prank(manager);
        target.beforeHook(
            _terms(), _args(), ModeLib.encodeSimpleSingle(), _deposit(address(vault)), hash, address(0), delegate
        );
    }

    function _upgradeData(address newImplementation) internal pure returns (bytes memory) {
        return abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (newImplementation, ""));
    }

    /// An upgrade to `v2` that runs its setup in the same call.
    function _upgradeWithSetupData() internal view returns (bytes memory) {
        return abi.encodeCall(
            UUPSUpgradeable.upgradeToAndCall, (address(v2), abi.encodeCall(QuestVoteEnforcerV2Mock.initializeV2, ()))
        );
    }

    function _scheduleOn(address target, bytes memory data, uint256 delay) internal {
        vm.prank(safe);
        timelock.schedule(target, 0, data, bytes32(0), bytes32(0), delay);
    }

    function _executeOn(address target, bytes memory data) internal {
        vm.prank(safe);
        timelock.execute(target, 0, data, bytes32(0), bytes32(0));
    }

    /// The Safe queues an upgrade, waits the delay and executes it.
    function _upgradeTo(address newImplementation) internal {
        bytes memory data = _upgradeData(newImplementation);
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        _executeOn(address(enforcer), data);
    }

    function _implementationOf(address proxy) internal view returns (address) {
        return address(uint160(uint256(vm.load(proxy, ERC1967Utils.IMPLEMENTATION_SLOT))));
    }

    /// The Timelock's `expectedStates` bitmap for an execution: the operation must be ready.
    function _readyBitmap() internal pure returns (bytes32) {
        return bytes32(2 ** uint256(TimelockController.OperationState.Ready));
    }

    ////////////////////////////// Through the Timelock, after its delay //////////////////////////////

    function test_Upgrade_LandsThroughTheTimelockAfterSevenDays() public {
        bytes memory data = _upgradeData(address(v2));
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.expectEmit(true, false, false, false, address(enforcer));
        emit IERC1967.Upgraded(address(v2));
        _executeOn(address(enforcer), data);
        assertEq(_implementationOf(address(enforcer)), address(v2));
        assertEq(QuestVoteEnforcerV2Mock(address(enforcer)).version(), 2);
    }

    function test_RevertWhen_TheUpgradeRunsBeforeTheDelay() public {
        bytes memory data = _upgradeData(address(v2));
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY - 1);
        bytes32 id = timelock.hashOperation(address(enforcer), 0, data, bytes32(0), bytes32(0));
        vm.expectRevert(
            abi.encodeWithSelector(TimelockController.TimelockUnexpectedOperationState.selector, id, _readyBitmap())
        );
        _executeOn(address(enforcer), data);
        assertEq(_implementationOf(address(enforcer)), address(implementation));
    }

    function test_RevertWhen_TheUpgradeIsScheduledWithLessThanTheDelay() public {
        bytes memory data = _upgradeData(address(v2));
        vm.expectRevert(abi.encodeWithSelector(TimelockController.TimelockInsufficientDelay.selector, DELAY - 1, DELAY));
        _scheduleOn(address(enforcer), data, DELAY - 1);
    }

    function testFuzz_RevertWhen_AnyoneButTheSafeSchedules(address who) public {
        vm.assume(who != safe);
        bytes memory data = _upgradeData(address(v2));
        bytes32 role = timelock.PROPOSER_ROLE();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, who, role));
        vm.prank(who);
        timelock.schedule(address(enforcer), 0, data, bytes32(0), bytes32(0), DELAY);
    }

    function testFuzz_RevertWhen_AnyoneButTheSafeExecutes(address who) public {
        vm.assume(who != safe);
        bytes memory data = _upgradeData(address(v2));
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        bytes32 role = timelock.EXECUTOR_ROLE();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, who, role));
        vm.prank(who);
        timelock.execute(address(enforcer), 0, data, bytes32(0), bytes32(0));
    }

    /// The Safe can withdraw a queued upgrade before it lands.
    function test_RevertWhen_ACancelledUpgradeIsExecuted() public {
        bytes memory data = _upgradeData(address(v2));
        _scheduleOn(address(enforcer), data, DELAY);
        bytes32 id = timelock.hashOperation(address(enforcer), 0, data, bytes32(0), bytes32(0));
        vm.prank(safe);
        timelock.cancel(id);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(
            abi.encodeWithSelector(TimelockController.TimelockUnexpectedOperationState.selector, id, _readyBitmap())
        );
        _executeOn(address(enforcer), data);
    }

    /// The delay changes only through the Timelock itself, so a shorter delay waits the current one.
    function test_RevertWhen_TheSafeChangesTheDelayDirectly() public {
        vm.expectRevert(abi.encodeWithSelector(TimelockController.TimelockUnauthorizedCaller.selector, safe));
        vm.prank(safe);
        timelock.updateDelay(1 days);
    }

    function test_Timelock_DelayChangesOnlyAfterTheCurrentDelay() public {
        bytes memory data = abi.encodeCall(TimelockController.updateDelay, (1 days));
        _scheduleOn(address(timelock), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        _executeOn(address(timelock), data);
        assertEq(timelock.getMinDelay(), 1 days);
    }

    ////////////////////////////// At the launch: a delay of 0 (ADR 0132) //////////////////////////////

    /// Replaces the suite's Timelock and proxy with the launch's: a Timelock created with the
    /// deploy script's delay, the Safe its only proposer, canceller and executor.
    function _launch() internal {
        address[] memory safes = new address[](1);
        safes[0] = safe;
        timelock = new TimelockController(new DeployQuestVoteEnforcer().UPGRADE_DELAY(), safes, safes, address(0));
        address[] memory admins = new address[](1);
        admins[0] = admin;
        enforcer = EnforcerProxy.deploy(implementation, _config(), enforcerOwner, address(timelock), safe, admins);
    }

    function test_Launch_TheTimelockStartsWithNoDelay() public {
        _launch();
        assertEq(timelock.getMinDelay(), 0);
    }

    /// While the delay is 0, an upgrade lands in the block the Safe schedules it: members get no
    /// notice (spec ADR 0132).
    function test_Launch_AnUpgradeLandsAsSoonAsTheSafeSchedulesIt() public {
        _launch();
        bytes memory data = _upgradeData(address(v2));
        _scheduleOn(address(enforcer), data, 0);
        _executeOn(address(enforcer), data);
        assertEq(_implementationOf(address(enforcer)), address(v2));
    }

    ////////////////////////////// What an upgrade may point to //////////////////////////////

    /// A target with no `proxiableUUID` (here the vault) cannot become the implementation.
    function test_RevertWhen_TheUpgradeTargetIsNotUUPS() public {
        bytes memory data = _upgradeData(address(vault));
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(ERC1967Utils.ERC1967InvalidImplementation.selector, address(vault)));
        _executeOn(address(enforcer), data);
    }

    function test_RevertWhen_TheUpgradeTargetNamesAnotherSlot() public {
        address wrong = address(new WrongSlotImplementation());
        bytes memory data = _upgradeData(wrong);
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(abi.encodeWithSelector(UUPSUpgradeable.UUPSUnsupportedProxiableUUID.selector, bytes32(uint256(1))));
        _executeOn(address(enforcer), data);
    }

    /// `upgradeToAndCall` works through the proxy only: on the implementation it reverts, even
    /// for the Timelock.
    function test_RevertWhen_UpgradeToAndCallRunsOnTheImplementation() public {
        vm.expectRevert(UUPSUpgradeable.UUPSUnauthorizedCallContext.selector);
        vm.prank(address(timelock));
        implementation.upgradeToAndCall(address(v2), "");
    }

    function test_ProxiableUUID_AnswersOnTheImplementationOnly() public {
        assertEq(implementation.proxiableUUID(), ERC1967Utils.IMPLEMENTATION_SLOT);
        vm.expectRevert(UUPSUpgradeable.UUPSUnauthorizedCallContext.selector);
        enforcer.proxiableUUID();
    }

    ////////////////////////////// What survives an upgrade //////////////////////////////

    function test_Upgrade_KeepsTheSettingsTheRolesAndTheAdmins() public {
        address otherAdmin = makeAddr("otherQuestAdmin");
        address nextOwner = makeAddr("nextOwner");
        vm.startPrank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        enforcer.transferOwnership(nextOwner);
        vm.stopPrank();

        _upgradeTo(address(v2));

        assertEq(address(enforcer.MULTI_VAULT()), address(vault));
        assertEq(address(enforcer.DELEGATION_MANAGER()), manager);
        assertEq(enforcer.DAO_ID(), dao);
        assertEq(enforcer.COLLECTION_ID(), collection);
        assertEq(enforcer.BEST_OF_ID(), bestOf);
        assertEq(enforcer.STARTS_ON_ID(), startsOn);
        assertEq(enforcer.ENDS_ON_ID(), endsOn);
        assertEq(enforcer.DELEGATE_OPENS(), OPENS);
        assertEq(enforcer.DELEGATE_CLOSES(), CLOSES);
        assertEq(enforcer.timelock(), address(timelock));
        assertEq(enforcer.pauser(), safe);
        assertEq(enforcer.owner(), enforcerOwner);
        assertEq(enforcer.pendingOwner(), nextOwner);
        assertTrue(enforcer.isAdmin(admin) && enforcer.isAdmin(otherAdmin));
        assertFalse(enforcer.paused());
    }

    /// The use flags survive (spec ADR 0110): a delegation used before the upgrade stays used on
    /// its quest, and one signed before but unused still votes after.
    function test_Upgrade_KeepsTheUseFlagsAndEveryDelegationSignedBefore() public {
        _voteOn(enforcer, HASH);
        _upgradeTo(address(v2));
        assertTrue(enforcer.isUsed(manager, HASH, quest), "flag lost");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _voteOn(enforcer, HASH);
        _voteOn(enforcer, OTHER_HASH);
        assertTrue(enforcer.isUsed(manager, OTHER_HASH, quest));
    }

    function test_RevertWhen_InitializeRunsAgainAfterTheUpgrade() public {
        _upgradeTo(address(v2));
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory none = new address[](0);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        enforcer.initialize(c, enforcerOwner, address(timelock), safe, none);
    }

    ////////////////////////////// A version's setup, and value sent with an upgrade //////////////////////////////

    /// A version's setup runs inside the scheduled `upgradeToAndCall`, so nothing runs between the
    /// upgrade and the setup.
    function test_Upgrade_RunsTheNextVersionsSetupInTheScheduledCall() public {
        bytes memory data = _upgradeWithSetupData();
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.expectEmit(address(enforcer));
        emit Initializable.Initialized(2);
        _executeOn(address(enforcer), data);
        assertEq(QuestVoteEnforcerV2Mock(address(enforcer)).version(), 2);
    }

    /// `reinitializer` alone would let anyone run the setup of a version upgraded without it, and
    /// choose its new settings: the setup also checks that the Timelock calls it.
    function testFuzz_RevertWhen_AnyoneButTheTimelockRunsTheNextVersionsSetup(address who) public {
        vm.assume(who != address(timelock));
        _upgradeTo(address(v2));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotTheTimelock.selector, who));
        vm.prank(who);
        QuestVoteEnforcerV2Mock(address(enforcer)).initializeV2();
    }

    function test_RevertWhen_TheNextVersionsSetupRunsTwice() public {
        bytes memory data = _upgradeWithSetupData();
        _scheduleOn(address(enforcer), data, DELAY);
        vm.warp(block.timestamp + DELAY);
        _executeOn(address(enforcer), data);
        bytes memory again = abi.encodeCall(QuestVoteEnforcerV2Mock.initializeV2, ());
        _scheduleOn(address(enforcer), again, DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        _executeOn(address(enforcer), again);
    }

    /// TRUST sent with an upgrade cannot stay in the proxy, which could never send it back: with
    /// no setup, ERC-1967 refuses any value.
    function test_RevertWhen_TheUpgradeCarriesValue() public {
        bytes memory data = _upgradeData(address(v2));
        vm.prank(safe);
        timelock.schedule(address(enforcer), 1, data, bytes32(0), bytes32(0), DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.deal(safe, 1);
        vm.expectRevert(ERC1967Utils.ERC1967NonPayable.selector);
        vm.prank(safe);
        timelock.execute{value: 1}(address(enforcer), 1, data, bytes32(0), bytes32(0));
        assertEq(_implementationOf(address(enforcer)), address(implementation));
    }

    /// With a setup, the value reaches the setup, which is not payable.
    function test_RevertWhen_TheUpgradeAndItsSetupCarryValue() public {
        bytes memory data = _upgradeWithSetupData();
        vm.prank(safe);
        timelock.schedule(address(enforcer), 1, data, bytes32(0), bytes32(0), DELAY);
        vm.warp(block.timestamp + DELAY);
        vm.deal(safe, 1);
        vm.expectRevert(Address.FailedInnerCall.selector);
        vm.prank(safe);
        timelock.execute{value: 1}(address(enforcer), 1, data, bytes32(0), bytes32(0));
        assertEq(_implementationOf(address(enforcer)), address(implementation));
    }

    ////////////////////////////// A delegation naming the implementation //////////////////////////////

    /// The implementation holds no settings, so a delegation that names it instead of the proxy
    /// can never vote: its DelegationManager setting is zero, and the DelegationManager is refused
    /// as any other caller is (ADR 0122).
    function test_RevertWhen_ADelegationNamesTheImplementation() public {
        assertEq(address(implementation.DELEGATION_MANAGER()), address(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, manager));
        _voteOn(implementation, HASH);
    }

    /// Whoever calls and whatever the execution targets, the zero vault included. The zero
    /// address never sends a call, so it is left out.
    function testFuzz_RevertWhen_ADelegationNamesTheImplementationWhoeverCalls(address caller, address target)
        public
    {
        vm.assume(caller != address(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, caller));
        vm.prank(caller);
        implementation.beforeHook(
            _terms(), _args(), ModeLib.encodeSimpleSingle(), _deposit(target), HASH, address(0), delegate
        );
    }

    /// An execution aimed at the zero address, which matches the empty vault setting, is refused
    /// on its caller before any vault read.
    function test_RevertWhen_ADelegationNamesTheImplementationAndTargetsZero() public {
        ModeCode mode = ModeLib.encodeSimpleSingle();
        bytes memory exec = _deposit(address(0));
        bytes memory args = _args();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, manager));
        vm.prank(manager);
        implementation.beforeHook(_terms(), args, mode, exec, HASH, address(0), delegate);
    }
}
