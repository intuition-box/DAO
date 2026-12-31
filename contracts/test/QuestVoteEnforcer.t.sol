// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test, Vm} from "forge-std/Test.sol";
import {
    ModeLib,
    ModeCode,
    ModePayload,
    CALLTYPE_SINGLE,
    CALLTYPE_BATCH,
    EXECTYPE_DEFAULT,
    EXECTYPE_TRY,
    MODE_DEFAULT
} from "@erc7579/lib/ModeLib.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {IERC1967} from "@openzeppelin/contracts/interfaces/IERC1967.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";

import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";
import {EnforcerProxy} from "./utils/EnforcerProxy.sol";

/// @notice Unit suite for `QuestVoteEnforcer` against `MockMultiVault`, driven through its ERC-1967
///         proxy (ADR 0110). The test drives the hook as the DelegationManager does
///         (`msg.sender` = the manager, `_delegationHash` = the link's hash); chain-level behaviour
///         (relays, revocation, expiry, the vault itself) is in the fork suite. Spec:
///         `spec/plan/quest-delegation.md`, `spec/plan/graph-domains.md`, ADRs 0002, 0004, 0005,
///         0008, 0110, 0150, 0151, 0153.
contract QuestVoteEnforcerTest is Test {
    MockMultiVault internal vault;
    QuestVoteEnforcer internal implementation;
    QuestVoteEnforcer internal enforcer;

    /// The only account that may upgrade, and the pauser (the DAO's Safe), ADR 0110.
    address internal timelock = makeAddr("timelock");
    address internal pauser = makeAddr("pauser");
    address internal enforcerOwner = makeAddr("enforcerOwner");
    address internal admin = makeAddr("questAdmin");
    address internal otherAdmin = makeAddr("otherQuestAdmin");
    address internal stranger = makeAddr("stranger");
    address internal manager = makeAddr("delegationManager");
    address internal otherManager = makeAddr("otherDelegationManager");
    address internal wallet = makeAddr("ownerWallet");
    address internal delegate = makeAddr("delegateWallet");
    /// The owner's delegation manager (spec ADR 0032); `va` is the owner's voting account.
    address internal dm = makeAddr("ownerDelegationManager");
    address internal va;

    uint256 internal constant CURVE_ID = 1;
    uint256 internal constant STAKE = 1e16;
    uint256 internal constant CAP = 1 ether;
    /// The depth the tests' links sign: 5, what the enforcer read in terms without one before the
    /// 224-byte terms became the only ones (spec ADR 0186).
    uint256 internal constant DEPTH = 5;
    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    uint256 internal constant START = 1_765_152_000;
    uint256 internal constant END = START + 7 days;

    bytes32 internal constant HASH = keccak256("delegation hash");
    bytes32 internal constant LINK = keccak256("the delegate's manager link");
    bytes32 internal constant OTHER_HASH = keccak256("other delegation hash");

    bytes32 internal bestOf = keccak256("best of");
    /// `(child, is subdomain of, parent)` links the tree below a domain (ADRs 0134, 0150).
    bytes32 internal subdomainOf = keccak256("is subdomain of");
    /// `(domain, is domain of, DAO)` hangs a domain from the DAO (ADRs 0134, 0150).
    bytes32 internal isDomainOf = keccak256("is domain of");
    /// The DAO level, the triple `(DAO, of, intuition.box)` (ADR 0112); the mock treats it as opaque.
    bytes32 internal dao = keccak256("(DAO, of, intuition.box)");
    bytes32 internal collection = keccak256("Intuition.box Quest");
    bytes32 internal startsOn = keccak256("starts_on");
    bytes32 internal endsOn = keccak256("ends_on");
    bytes32 internal quest = keccak256("quest fixture");
    bytes32 internal otherQuest = keccak256("other quest fixture");
    bytes32 internal outsideQuest = keccak256("quest outside the collection");
    bytes32 internal topic = keccak256("topic domain fixture");
    /// A domain the Safe adds after the deployment, and one of its scheduled domains (ADR 0150).
    bytes32 internal budget = keccak256("Budget fixture");
    bytes32 internal round = keccak256("budget round fixture");
    bytes32 internal entryA = keccak256("entry A fixture");
    bytes32 internal entryB = keccak256("entry B fixture");

    bytes32 internal tripleA;
    bytes32 internal tripleB;
    bytes32 internal counterA;

    ModeCode internal singleMode;

    function setUp() public {
        vault = new MockMultiVault();
        // `initialize` requires the DAO and the collection to be created terms.
        vault.setTermCreated(dao, true);
        vault.setTermCreated(collection, true);
        // `initialize` requires the `is domain of` atom to be created (ADRs 0150, 0166).
        vault.setTermCreated(isDomainOf, true);
        // And the four other predicates the rules read (ADR 0187).
        vault.setTermCreated(bestOf, true);
        vault.setTermCreated(subdomainOf, true);
        vault.setTermCreated(startsOn, true);
        vault.setTermCreated(endsOn, true);
        // `initialize` requires code at the DelegationManager (ADR 0122); a lone STOP answers
        // nothing, so every read of it in this suite is mocked.
        vm.etch(manager, hex"00");
        implementation = new QuestVoteEnforcer();
        enforcer = _proxy(_config(), enforcerOwner, _admins1(admin));

        // The tree (ADRs 0134, 0150): the quests hang from the DAO, `quest` and `otherQuest` from
        // the quests, each link held by the admin; `outsideQuest` hangs from nothing. Someone made
        // `quest` a subdomain of `topic`, a link no admin holds.
        _link(collection, isDomainOf, dao, admin);
        _link(quest, subdomainOf, collection, admin);
        _link(otherQuest, subdomainOf, collection, admin);
        bytes32 byAnyone = vault.calculateTripleId(quest, subdomainOf, topic);
        vault.setTermCreated(byAnyone, true);
        vault.setVaultType(byAnyone, 1);
        tripleA = vault.calculateTripleId(entryA, bestOf, quest);
        tripleB = vault.calculateTripleId(entryB, bestOf, quest);
        counterA = vault.getCounterIdFromTripleId(tripleA);

        _schedule(quest, START, END, admin);
        _schedule(otherQuest, START, END, admin);
        singleMode = ModeLib.encodeSimpleSingle();
        va = enforcer.votingAccountOf(wallet);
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

    /// A proxy to `implementation`, initialized as production does (ADR 0110).
    function _proxy(QuestVoteEnforcer.Config memory c, address owner_, address[] memory admins)
        internal
        returns (QuestVoteEnforcer)
    {
        return EnforcerProxy.deploy(implementation, c, owner_, timelock, pauser, admins);
    }

    /// The `initialize` calldata, for the tests that expect the proxy's deployment to revert.
    function _initData(QuestVoteEnforcer.Config memory c, address owner_, address[] memory admins)
        internal
        view
        returns (bytes memory)
    {
        return EnforcerProxy.initData(c, owner_, timelock, pauser, admins);
    }

    function _admins1(address a) internal pure returns (address[] memory list) {
        list = new address[](1);
        list[0] = a;
    }

    /// Creates `(questId, predicate, "<timestamp>")` held by `holder` on the default curve.
    function _date(bytes32 questId, bytes32 predicate, uint256 timestamp, address holder) internal {
        bytes memory data = bytes(vm.toString(timestamp));
        bytes32 atom = vault.calculateAtomId(data);
        vault.setTermCreated(atom, true);
        bytes32 triple = vault.calculateTripleId(questId, predicate, atom);
        vault.setTermCreated(triple, true);
        vault.setVaultType(triple, 1);
        vault.setShares(holder, triple, CURVE_ID, 1);
    }

    function _schedule(bytes32 questId, uint256 start, uint256 end, address holder) internal {
        _date(questId, startsOn, start, holder);
        _date(questId, endsOn, end, holder);
    }

    /// Creates the link `(child, predicate, parent)` as a positive triple `holder` holds shares on, on
    /// the default curve (ADR 0150).
    function _link(bytes32 child, bytes32 predicate, bytes32 parent, address holder) internal returns (bytes32 link) {
        link = vault.calculateTripleId(child, predicate, parent);
        vault.setTermCreated(link, true);
        vault.setVaultType(link, 1);
        vault.setShares(holder, link, CURVE_ID, 1);
    }

    /// Terms in the only layout the enforcer reads, at `DEPTH`, with no snapshot root (spec ADR
    /// 0186).
    function _termsOf(bytes32 domainId, uint256 cap, address manager_, bytes32 link)
        internal
        view
        returns (bytes memory)
    {
        return abi.encode(wallet, domainId, cap, manager_, link, DEPTH, bytes32(0));
    }

    function _terms() internal view returns (bytes memory) {
        return _termsOf(collection, CAP, address(0), bytes32(0));
    }

    function _termsWith(bytes32 domainId, uint256 cap) internal view returns (bytes memory) {
        return _termsOf(domainId, cap, address(0), bytes32(0));
    }

    /// A manager link's terms (spec ADR 0033): the wallet, the domain, the cap and the owner's
    /// delegation manager.
    function _managerTerms(bytes32 domainId, uint256 cap) internal view returns (bytes memory) {
        return _termsOf(domainId, cap, dm, bytes32(0));
    }

    /// A delegation's terms naming the delegate's manager link (spec ADR 0039).
    function _linkedTerms(bytes32 link) internal view returns (bytes memory) {
        return _termsOf(collection, CAP, address(0), link);
    }

    function _mockLink(bytes32 link, bool disabled) internal {
        vm.mockCall(manager, abi.encodeCall(IDelegationManager.disabledDelegations, (link)), abi.encode(disabled));
    }

    /// Drives the hook as the DelegationManager does for a manager link: its delegator is `delegator`.
    function _hookLink(bytes memory terms, bytes memory args, bytes memory exec, address delegator, address redeemer)
        internal
    {
        vm.prank(manager);
        enforcer.beforeHook(terms, args, singleMode, exec, HASH, delegator, redeemer);
    }

    function _witness(uint256 timestamp, address holder)
        internal
        pure
        returns (QuestVoteEnforcer.ScheduleWitness memory)
    {
        return QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(timestamp)), admin: holder});
    }

    /// Args with every field given (ADRs 0150, 0151).
    function _argsRaw(
        bytes32 sessionId,
        bytes32[] memory entries,
        QuestVoteEnforcer.ScheduleWitness memory s,
        QuestVoteEnforcer.ScheduleWitness memory e,
        bytes32[] memory path,
        address[] memory hopAdmins,
        bytes32[][] memory proofs
    ) internal pure returns (bytes memory) {
        return abi.encode(
            QuestVoteEnforcer.Args({
                sessionId: sessionId,
                entryIds: entries,
                startsOn: s,
                endsOn: e,
                path: path,
                hopAdmins: hopAdmins,
                proofs: proofs
            })
        );
    }

    /// Args whose path names the fixture admin at each hop, with no proof.
    function _argsPath(
        bytes32 sessionId,
        bytes32[] memory entries,
        QuestVoteEnforcer.ScheduleWitness memory s,
        QuestVoteEnforcer.ScheduleWitness memory e,
        bytes32[] memory path
    ) internal view returns (bytes memory) {
        return _argsRaw(sessionId, entries, s, e, path, _hopAdmins(path.length), new bytes32[][](0));
    }

    /// Args with the path from a quest up to the DAO (ADR 0154).
    function _argsFull(
        bytes32 questId,
        bytes32[] memory entries,
        QuestVoteEnforcer.ScheduleWitness memory s,
        QuestVoteEnforcer.ScheduleWitness memory e
    ) internal view returns (bytes memory) {
        return _argsPath(questId, entries, s, e, _questPath());
    }

    /// The path from a quest of the fixture tree up to the DAO: the quests, then the DAO (ADR 0154).
    function _questPath() internal view returns (bytes32[] memory) {
        return _two(collection, dao);
    }

    /// A path of two domains, nearest first.
    function _two(bytes32 first, bytes32 second) internal pure returns (bytes32[] memory path) {
        path = new bytes32[](2);
        path[0] = first;
        path[1] = second;
    }

    /// A path of three domains, nearest first.
    function _three(bytes32 first, bytes32 second, bytes32 third) internal pure returns (bytes32[] memory path) {
        path = new bytes32[](3);
        path[0] = first;
        path[1] = second;
        path[2] = third;
    }

    /// `count` hop admins, each the fixture admin.
    function _hopAdmins(uint256 count) internal view returns (address[] memory list) {
        list = new address[](count);
        for (uint256 i; i < count; ++i) {
            list[i] = admin;
        }
    }

    function _one(bytes32 entry) internal pure returns (bytes32[] memory entries) {
        entries = new bytes32[](1);
        entries[0] = entry;
    }

    /// Args for one entry of `questId`, with the quest's admin-held schedule.
    function _args(bytes32 questId, bytes32 entry) internal view returns (bytes memory) {
        return _argsFull(questId, _one(entry), _witness(START, admin), _witness(END, admin));
    }

    /// Args for one entry of `questId` with no schedule witness at all: an own vote reads none
    /// (spec ADR 0033); a delegated vote is refused on them.
    function _argsWithoutSchedule(bytes32 questId, bytes32 entry) internal view returns (bytes memory) {
        QuestVoteEnforcer.ScheduleWitness memory none;
        return _argsFull(questId, _one(entry), none, none);
    }

    function _argsN(uint256 count) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](count);
        for (uint256 i; i < count; ++i) {
            entries[i] = entryA;
        }
        return _argsFull(quest, entries, _witness(START, admin), _witness(END, admin));
    }

    function _exec(uint256 value, bytes memory callData) internal view returns (bytes memory) {
        return abi.encodePacked(address(vault), value, callData);
    }

    function _deposit(address receiver, bytes32 termId, uint256 value) internal view returns (bytes memory) {
        return _exec(value, abi.encodeCall(IMultiVault.deposit, (receiver, termId, CURVE_ID, 0)));
    }

    function _depositOn(bytes32 termId, uint256 curveId) internal view returns (bytes memory) {
        return _exec(STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, termId, curveId, 0)));
    }

    function _redeem(address receiver, bytes32 termId) internal view returns (bytes memory) {
        return _exec(0, abi.encodeCall(IMultiVault.redeem, (receiver, termId, CURVE_ID, STAKE, 0)));
    }

    function _batch(bytes4 selector, address receiver, uint256 count) internal view returns (bytes memory) {
        bytes32[] memory termIds = new bytes32[](count);
        uint256[] memory curveIds = new uint256[](count);
        uint256[] memory amounts = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            termIds[i] = tripleA;
            curveIds[i] = CURVE_ID;
            amounts[i] = STAKE;
        }
        uint256 value = selector == IMultiVault.depositBatch.selector ? STAKE * count : 0;
        return _exec(value, abi.encodeWithSelector(selector, receiver, termIds, curveIds, amounts, new uint256[](count)));
    }

    /// A two-term deposit batch on tripleA whose curve array is `curveIds`.
    function _batchCurves(uint256[] memory curveIds) internal view returns (bytes memory) {
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = tripleA;
        termIds[1] = tripleA;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = STAKE;
        amounts[1] = STAKE;
        return _exec(
            2 * STAKE, abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, curveIds, amounts, new uint256[](2)))
        );
    }

    function _hook(bytes memory terms, bytes memory args, bytes memory exec, address redeemer) internal {
        _hookAs(manager, HASH, terms, args, exec, redeemer);
    }

    function _hookAs(
        address caller,
        bytes32 delegationHash,
        bytes memory terms,
        bytes memory args,
        bytes memory exec,
        address redeemer
    ) internal {
        vm.prank(caller);
        enforcer.beforeHook(terms, args, singleMode, exec, delegationHash, address(0), redeemer);
    }

    function _delegateVote() internal {
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    function _toWindow() internal {
        vm.warp(START + OPENS);
    }

    ////////////////////////////// Mock fidelity //////////////////////////////

    /// The mock reverts like the real vault on an unknown id (0xbdd4a699, pinned on the fork).
    function test_Mock_GetVaultTypeRevertsLikeTheVaultOnAnUnknownId() public {
        bytes32 unknown = keccak256("never created");
        assertEq(MockMultiVault.MultiVaultCore_TermDoesNotExist.selector, bytes4(0xbdd4a699));
        vm.expectRevert(abi.encodeWithSelector(MockMultiVault.MultiVaultCore_TermDoesNotExist.selector, unknown));
        vault.getVaultType(unknown);
    }

    ////////////////////////////// Initialize (ADR 0110) //////////////////////////////

    /// Expects the proxy's deployment with `data` to revert with `reason`.
    function _expectDeployRevert(bytes memory data, bytes memory reason) internal {
        vm.expectRevert(reason);
        new ERC1967Proxy(address(implementation), data);
    }

    function test_Initialize_SetsTheSettingsTheRolesAndTheAdmins() public view {
        assertEq(address(enforcer.MULTI_VAULT()), address(vault));
        assertEq(address(enforcer.DELEGATION_MANAGER()), manager);
        assertEq(enforcer.DAO_ID(), dao);
        assertEq(enforcer.COLLECTION_ID(), collection);
        assertEq(enforcer.BEST_OF_ID(), bestOf);
        assertEq(enforcer.SUBDOMAIN_OF_ID(), subdomainOf);
        assertEq(enforcer.IS_DOMAIN_OF_ID(), isDomainOf);
        assertEq(enforcer.STARTS_ON_ID(), startsOn);
        assertEq(enforcer.ENDS_ON_ID(), endsOn);
        assertEq(enforcer.DELEGATE_OPENS(), OPENS);
        assertEq(enforcer.DELEGATE_CLOSES(), CLOSES);
        assertEq(enforcer.owner(), enforcerOwner);
        assertEq(enforcer.timelock(), timelock);
        assertEq(enforcer.pauser(), pauser);
        assertFalse(enforcer.paused());
        assertTrue(enforcer.isAdmin(admin));
        assertFalse(enforcer.isAdmin(otherAdmin));
    }

    /// The proxy holds the state; the implementation behind it holds none.
    function test_Initialize_LeavesTheImplementationEmpty() public view {
        assertEq(address(uint160(uint256(vm.load(address(enforcer), ERC1967Utils.IMPLEMENTATION_SLOT)))), address(implementation));
        assertEq(address(implementation.MULTI_VAULT()), address(0));
        assertEq(address(implementation.DELEGATION_MANAGER()), address(0));
        assertEq(implementation.DAO_ID(), bytes32(0));
        assertEq(implementation.IS_DOMAIN_OF_ID(), bytes32(0));
        assertEq(implementation.owner(), address(0));
        assertEq(implementation.timelock(), address(0));
        assertEq(implementation.pauser(), address(0));
        assertFalse(implementation.isAdmin(admin));
    }

    /// The settings are emitted once, then each initial admin is listed.
    function test_Initialize_EmitsTheSettingsThenEachInitialAdmin() public {
        address[] memory list = new address[](2);
        list[0] = admin;
        list[1] = otherAdmin;
        bytes memory data = _initData(_config(), enforcerOwner, list);
        vm.expectEmit(true, true, true, true);
        emit QuestVoteEnforcer.SettingsInitialized(_config(), timelock, pauser);
        vm.expectEmit(true, true, true, true);
        emit QuestVoteEnforcer.AdminSet(admin, true);
        vm.expectEmit(true, true, true, true);
        emit QuestVoteEnforcer.AdminSet(otherAdmin, true);
        QuestVoteEnforcer e = QuestVoteEnforcer(address(new ERC1967Proxy(address(implementation), data)));
        assertTrue(e.isAdmin(otherAdmin));
    }

    function test_Initialize_AcceptsNoInitialAdmin() public {
        QuestVoteEnforcer e = _proxy(_config(), enforcerOwner, new address[](0));
        assertFalse(e.isAdmin(admin));
    }

    /// The offsets are not range-checked (ADR 0008: the deploy script fixes them): any pair is kept.
    function testFuzz_Initialize_KeepsAnyOffsets(uint64 opens, uint64 closes) public {
        QuestVoteEnforcer.Config memory c = _config();
        c.delegateOpens = opens;
        c.delegateCloses = closes;
        QuestVoteEnforcer e = _proxy(c, enforcerOwner, _admins1(admin));
        assertEq(e.DELEGATE_OPENS(), opens);
        assertEq(e.DELEGATE_CLOSES(), closes);
    }

    function test_RevertWhen_InitializeRunsTwiceOnTheProxy() public {
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory list = _admins1(otherAdmin);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        enforcer.initialize(c, stranger, stranger, stranger, list);
    }

    function test_RevertWhen_InitializeRunsOnTheImplementation() public {
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory list = _admins1(admin);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        implementation.initialize(c, enforcerOwner, timelock, pauser, list);
    }

    function test_RevertWhen_InitializeVaultIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.multiVault = IMultiVault(address(0));
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroAddress.selector));
    }

    function test_RevertWhen_InitializeDelegationManagerIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.delegationManager = IDelegationManager(address(0));
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroAddress.selector));
    }

    /// A wallet or a typo as the DelegationManager is refused: only a contract can run the hook
    /// (ADR 0122).
    function test_RevertWhen_InitializeDelegationManagerHasNoCode() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.delegationManager = IDelegationManager(stranger);
        _expectDeployRevert(
            _initData(c, enforcerOwner, _admins1(admin)),
            abi.encodeWithSelector(QuestVoteEnforcer.NoCodeAt.selector, stranger)
        );
    }

    function testFuzz_RevertWhen_InitializeDelegationManagerIsAnyAccountWithoutCode(address account) public {
        vm.assume(account != address(0) && account.code.length == 0);
        QuestVoteEnforcer.Config memory c = _config();
        c.delegationManager = IDelegationManager(account);
        _expectDeployRevert(
            _initData(c, enforcerOwner, _admins1(admin)),
            abi.encodeWithSelector(QuestVoteEnforcer.NoCodeAt.selector, account)
        );
    }

    function test_RevertWhen_InitializeDaoIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.daoId = bytes32(0);
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroTermId.selector));
    }

    function test_RevertWhen_InitializeCollectionIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.collectionId = bytes32(0);
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroTermId.selector));
    }

    function test_RevertWhen_InitializeBestOfIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.bestOfId = bytes32(0);
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroTermId.selector));
    }

    function test_RevertWhen_InitializeSubdomainOfIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.subdomainOfId = bytes32(0);
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroTermId.selector));
    }

    /// `is domain of` comes with the other settings: a proxy cannot start without the predicate the
    /// tree's top links use (ADRs 0150, 0166).
    function test_RevertWhen_InitializeIsDomainOfIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.isDomainOfId = bytes32(0);
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroTermId.selector));
    }

    function testFuzz_RevertWhen_InitializeIsDomainOfIsAnyUncreatedTerm(bytes32 isDomainOfId) public {
        vm.assume(isDomainOfId != bytes32(0) && !vault.isTermCreated(isDomainOfId));
        QuestVoteEnforcer.Config memory c = _config();
        c.isDomainOfId = isDomainOfId;
        _expectDeployRevert(
            _initData(c, enforcerOwner, _admins1(admin)),
            abi.encodeWithSelector(QuestVoteEnforcer.TermNotCreated.selector, isDomainOfId)
        );
    }

    function test_RevertWhen_InitializeStartsOnIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.startsOnId = bytes32(0);
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroTermId.selector));
    }

    function test_RevertWhen_InitializeEndsOnIsZero() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.endsOnId = bytes32(0);
        _expectDeployRevert(_initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.ZeroTermId.selector));
    }

    function test_RevertWhen_InitializeOwnerIsZero() public {
        _expectDeployRevert(
            _initData(_config(), address(0), _admins1(admin)),
            abi.encodeWithSelector(OwnableUpgradeable.OwnableInvalidOwner.selector, address(0))
        );
    }

    function test_RevertWhen_InitializeTimelockIsZero() public {
        bytes memory data = EnforcerProxy.initData(_config(), enforcerOwner, address(0), pauser, _admins1(admin));
        _expectDeployRevert(data, abi.encodeWithSelector(QuestVoteEnforcer.ZeroAddress.selector));
    }

    function test_RevertWhen_InitializePauserIsZero() public {
        bytes memory data = EnforcerProxy.initData(_config(), enforcerOwner, timelock, address(0), _admins1(admin));
        _expectDeployRevert(data, abi.encodeWithSelector(QuestVoteEnforcer.ZeroAddress.selector));
    }

    /// The DAO must be a created term (a triple on the real vault, ADR 0112).
    function test_RevertWhen_InitializeDaoIsNotCreated() public {
        vault.setTermCreated(dao, false);
        _expectDeployRevert(
            _initData(_config(), enforcerOwner, _admins1(admin)),
            abi.encodeWithSelector(QuestVoteEnforcer.TermNotCreated.selector, dao)
        );
    }

    function test_RevertWhen_InitializeCollectionIsNotCreated() public {
        vault.setTermCreated(collection, false);
        _expectDeployRevert(
            _initData(_config(), enforcerOwner, _admins1(admin)),
            abi.encodeWithSelector(QuestVoteEnforcer.TermNotCreated.selector, collection)
        );
    }

    function testFuzz_RevertWhen_InitializeDaoIsAnyUncreatedTerm(bytes32 daoId) public {
        vm.assume(daoId != bytes32(0) && !vault.isTermCreated(daoId));
        QuestVoteEnforcer.Config memory c = _config();
        c.daoId = daoId;
        _expectDeployRevert(
            _initData(c, enforcerOwner, _admins1(admin)), abi.encodeWithSelector(QuestVoteEnforcer.TermNotCreated.selector, daoId)
        );
    }

    /// The four other predicates must be created terms too: with one that nobody created, no vote,
    /// or no delegated vote, would ever pass, and only an upgrade could set it again (ADR 0187).
    function test_RevertWhen_InitializeAPredicateIsNotCreated() public {
        bytes32[4] memory predicates = [bestOf, subdomainOf, startsOn, endsOn];
        for (uint256 i; i < predicates.length; ++i) {
            vault.setTermCreated(predicates[i], false);
            _expectDeployRevert(
                _initData(_config(), enforcerOwner, _admins1(admin)),
                abi.encodeWithSelector(QuestVoteEnforcer.TermNotCreated.selector, predicates[i])
            );
            vault.setTermCreated(predicates[i], true);
        }
    }

    function testFuzz_RevertWhen_InitializeAPredicateIsAnyUncreatedTerm(uint256 which, bytes32 id) public {
        vm.assume(id != bytes32(0) && !vault.isTermCreated(id));
        QuestVoteEnforcer.Config memory c = _config();
        which = bound(which, 0, 3);
        if (which == 0) c.bestOfId = id;
        else if (which == 1) c.subdomainOfId = id;
        else if (which == 2) c.startsOnId = id;
        else c.endsOnId = id;
        _expectDeployRevert(
            _initData(c, enforcerOwner, _admins1(admin)),
            abi.encodeWithSelector(QuestVoteEnforcer.TermNotCreated.selector, id)
        );
    }

    /// With two terms nobody created, the error names the one `initialize` reads first: the DAO, the
    /// collection, `is domain of`, `best of`, `is subdomain of`, `starts_on`, then `ends_on`. A failed
    /// deployment names one id, and this is the one.
    function test_RevertWhen_InitializeTwoTermsAreNotCreated_NamesTheFirstItReads() public {
        bytes32[7] memory inOrder = [dao, collection, isDomainOf, bestOf, subdomainOf, startsOn, endsOn];
        for (uint256 i; i + 1 < inOrder.length; ++i) {
            vault.setTermCreated(inOrder[i], false);
            vault.setTermCreated(inOrder[i + 1], false);
            _expectDeployRevert(
                _initData(_config(), enforcerOwner, _admins1(admin)),
                abi.encodeWithSelector(QuestVoteEnforcer.TermNotCreated.selector, inOrder[i])
            );
            vault.setTermCreated(inOrder[i], true);
            vault.setTermCreated(inOrder[i + 1], true);
        }
    }

    function test_RevertWhen_InitializeHasTooManyAdmins() public {
        uint256 max = enforcer.MAX_INITIAL_ADMINS();
        address[] memory list = new address[](max + 1);
        for (uint256 i; i < list.length; ++i) {
            list[i] = makeAddr(string.concat("initial admin ", vm.toString(i)));
        }
        _expectDeployRevert(
            _initData(_config(), enforcerOwner, list),
            abi.encodeWithSelector(QuestVoteEnforcer.TooManyAdmins.selector, max + 1, max)
        );
    }

    function test_RevertWhen_InitializeAdminIsZero() public {
        _expectDeployRevert(
            _initData(_config(), enforcerOwner, _admins1(address(0))), abi.encodeWithSelector(QuestVoteEnforcer.ZeroAddress.selector)
        );
    }

    function test_RevertWhen_InitializeAdminIsListedTwice() public {
        address[] memory list = new address[](2);
        list[0] = admin;
        list[1] = admin;
        _expectDeployRevert(
            _initData(_config(), enforcerOwner, list),
            abi.encodeWithSelector(QuestVoteEnforcer.AdminUnchanged.selector, admin, true)
        );
    }

    ////////////////////////////// Upgrades: the Timelock only (ADR 0110) //////////////////////////////

    function _implementationOf(QuestVoteEnforcer proxy) internal view returns (address) {
        return address(uint160(uint256(vm.load(address(proxy), ERC1967Utils.IMPLEMENTATION_SLOT))));
    }

    function test_Upgrade_ByTheTimelock() public {
        QuestVoteEnforcer next = new QuestVoteEnforcer();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit IERC1967.Upgraded(address(next));
        vm.prank(timelock);
        enforcer.upgradeToAndCall(address(next), "");
        assertEq(_implementationOf(enforcer), address(next));
    }

    function testFuzz_RevertWhen_UpgradeByAnyoneButTheTimelock(address caller) public {
        vm.assume(caller != timelock);
        QuestVoteEnforcer next = new QuestVoteEnforcer();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotTheTimelock.selector, caller));
        vm.prank(caller);
        enforcer.upgradeToAndCall(address(next), "");
        assertEq(_implementationOf(enforcer), address(implementation));
    }

    /// The owner keeps the admin list, not the code.
    function test_RevertWhen_TheOwnerUpgrades() public {
        QuestVoteEnforcer next = new QuestVoteEnforcer();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotTheTimelock.selector, enforcerOwner));
        vm.prank(enforcerOwner);
        enforcer.upgradeToAndCall(address(next), "");
    }

    /// The Safe pauses, but upgrades only through the Timelock and its delay.
    function test_RevertWhen_TheSafeUpgradesWithoutTheTimelock() public {
        QuestVoteEnforcer next = new QuestVoteEnforcer();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotTheTimelock.selector, pauser));
        vm.prank(pauser);
        enforcer.upgradeToAndCall(address(next), "");
    }

    ////////////////////////////// Pause (ADRs 0110, 0116, 0117) //////////////////////////////

    function _pause() internal {
        vm.prank(pauser);
        enforcer.pause();
    }

    function _unpause() internal {
        vm.prank(pauser);
        enforcer.unpause();
    }

    function test_Pause_ByThePauserEmitsPaused() public {
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit PausableUpgradeable.Paused(pauser);
        _pause();
        assertTrue(enforcer.paused());
    }

    function test_Unpause_ByThePauserEmitsUnpaused() public {
        _pause();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit PausableUpgradeable.Unpaused(pauser);
        _unpause();
        assertFalse(enforcer.paused());
    }

    function test_RevertWhen_PausedDelegatedVote() public {
        _toWindow();
        _pause();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// The owner's own vote, through the manager link, stops too (ADR 0033).
    function test_RevertWhen_PausedOwnVote() public {
        _pause();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _hookLink(_managerTerms(collection, CAP), _argsWithoutSchedule(quest, entryA), exec, va, dm);
    }

    /// The wallet redeeming a delegation itself is delegated like any other redeemer (ADR 0129),
    /// and stops too: unpaused, this vote passes.
    function test_RevertWhen_PausedWalletRedeemsThroughADelegation() public {
        _toWindow();
        _pause();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _hook(_terms(), _args(quest, entryA), exec, wallet);
    }

    /// While paused, the hook reverts before it reads anything it is given.
    function testFuzz_RevertWhen_PausedWhateverTheHookCarries(
        bytes calldata terms,
        bytes calldata args,
        bytes32 mode,
        bytes calldata exec,
        bytes32 delegationHash,
        address delegator,
        address redeemer
    ) public {
        _pause();
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        vm.prank(manager);
        enforcer.beforeHook(terms, args, ModeCode.wrap(mode), exec, delegationHash, delegator, redeemer);
    }

    function test_Unpause_LetsVotesThroughAgain() public {
        _toWindow();
        _pause();
        _unpause();
        _delegateVote();
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// A pause changes no rule: a delegation used before it is still used after it.
    function test_Pause_KeepsTheUseFlags() public {
        _toWindow();
        _delegateVote();
        _pause();
        _unpause();
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(_terms(), _args(quest, entryB), exec, delegate);
    }

    function testFuzz_RevertWhen_PauseByAnyoneButThePauser(address caller) public {
        vm.assume(caller != pauser);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotThePauser.selector, caller));
        vm.prank(caller);
        enforcer.pause();
    }

    function testFuzz_RevertWhen_UnpauseByAnyoneButThePauser(address caller) public {
        vm.assume(caller != pauser);
        _pause();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotThePauser.selector, caller));
        vm.prank(caller);
        enforcer.unpause();
    }

    /// Neither the owner nor the Timelock pauses: the pauser alone (ADR 0110).
    function test_RevertWhen_TheOwnerOrTheTimelockPauses() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotThePauser.selector, enforcerOwner));
        vm.prank(enforcerOwner);
        enforcer.pause();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotThePauser.selector, timelock));
        vm.prank(timelock);
        enforcer.pause();
    }

    function test_RevertWhen_PauseWhilePaused() public {
        _pause();
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        vm.prank(pauser);
        enforcer.pause();
    }

    function test_RevertWhen_UnpauseWhileNotPaused() public {
        vm.expectRevert(PausableUpgradeable.ExpectedPause.selector);
        vm.prank(pauser);
        enforcer.unpause();
    }

    /// The pause stops votes only (ADR 0117): the owner still keeps the admin list.
    function test_SetAdmin_WorksWhilePaused() public {
        _pause();
        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        assertTrue(enforcer.isAdmin(otherAdmin));
    }

    /// The pause stops votes only (ADR 0117): the Timelock can still upgrade, and the pause holds.
    function test_Upgrade_WorksWhilePausedAndThePauseHolds() public {
        _pause();
        QuestVoteEnforcer next = new QuestVoteEnforcer();
        vm.prank(timelock);
        enforcer.upgradeToAndCall(address(next), "");
        assertEq(_implementationOf(enforcer), address(next));
        assertTrue(enforcer.paused());
    }

    ////////////////////////////// Admin list (ADRs 0005, 0008) //////////////////////////////

    function test_SetAdmin_AddsAndEmits() public {
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.AdminSet(otherAdmin, true);
        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        assertTrue(enforcer.isAdmin(otherAdmin));
    }

    function test_SetAdmin_RemovesAndEmits() public {
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.AdminSet(admin, false);
        vm.prank(enforcerOwner);
        enforcer.setAdmin(admin, false);
        assertFalse(enforcer.isAdmin(admin));
    }

    function test_RevertWhen_SetAdminByNonOwner() public {
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, admin));
        vm.prank(admin);
        enforcer.setAdmin(otherAdmin, true);
    }

    function test_RevertWhen_SetAdminZero() public {
        vm.expectRevert(QuestVoteEnforcer.ZeroAddress.selector);
        vm.prank(enforcerOwner);
        enforcer.setAdmin(address(0), true);
    }

    function test_RevertWhen_SetAdminUnchanged() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.AdminUnchanged.selector, admin, true));
        vm.prank(enforcerOwner);
        enforcer.setAdmin(admin, true);
    }

    function test_RevertWhen_RenounceOwnership() public {
        vm.expectRevert(QuestVoteEnforcer.RenounceDisabled.selector);
        vm.prank(enforcerOwner);
        enforcer.renounceOwnership();
        assertEq(enforcer.owner(), enforcerOwner);
    }

    function test_OwnershipTransfersInTwoSteps() public {
        address next = makeAddr("nextOwner");
        vm.prank(enforcerOwner);
        enforcer.transferOwnership(next);
        assertEq(enforcer.owner(), enforcerOwner);
        vm.prank(next);
        enforcer.acceptOwnership();
        assertEq(enforcer.owner(), next);
        vm.prank(next);
        enforcer.setAdmin(otherAdmin, true);
        assertTrue(enforcer.isAdmin(otherAdmin));
    }

    ////////////////////////////// Decoding //////////////////////////////

    /// Terms with every field (ADRs 0151, 0153).
    function _treeTerms(bytes32 domainId, uint256 maxDepth, bytes32 root) internal view returns (bytes memory) {
        return abi.encode(
            QuestVoteEnforcer.Terms({
                wallet: wallet,
                domainId: domainId,
                capPerSession: CAP,
                manager: address(0),
                delegateLink: bytes32(0),
                maxDepth: maxDepth,
                snapshotRoot: root
            })
        );
    }

    function test_GetTermsInfo_DecodesTreeTerms() public view {
        bytes32 root = keccak256("root");
        bytes memory terms =
            abi.encode(wallet, dao, CAP, dm, LINK, uint256(3), root);
        assertEq(terms.length, enforcer.TREE_TERMS_LENGTH());
        QuestVoteEnforcer.Terms memory t = enforcer.getTermsInfo(terms);
        assertEq(t.wallet, wallet);
        assertEq(t.domainId, dao);
        assertEq(t.capPerSession, CAP);
        assertEq(t.manager, dm);
        assertEq(t.delegateLink, LINK);
        assertEq(t.maxDepth, 3);
        assertEq(t.snapshotRoot, root);
    }

    function testFuzz_GetTermsInfo_RoundTripsTreeTerms(
        address w,
        bytes32 domainId,
        uint256 cap,
        address m,
        bytes32 link,
        uint256 depthSeed,
        bytes32 root
    ) public view {
        uint256 depth = bound(depthSeed, 0, enforcer.MAX_PATH_HOPS());
        QuestVoteEnforcer.Terms memory t =
            enforcer.getTermsInfo(abi.encode(w, domainId, cap, m, link, depth, root));
        assertEq(t.wallet, w);
        assertEq(t.domainId, domainId);
        assertEq(t.capPerSession, cap);
        assertEq(t.manager, m);
        assertEq(t.delegateLink, link);
        assertEq(t.maxDepth, depth);
        assertEq(t.snapshotRoot, root);
    }

    /// No link reaches deeper than `MAX_PATH_HOPS`, whatever it signs (ADR 0153).
    function testFuzz_RevertWhen_TermsSignADepthAboveTheMost(uint256 depth) public {
        depth = bound(depth, enforcer.MAX_PATH_HOPS() + 1, type(uint256).max);
        bytes memory terms = _treeTerms(collection, depth, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidMaxDepth.selector, depth, 8));
        enforcer.getTermsInfo(terms);
    }

    function test_RevertWhen_TermsAreShorterThanTreeTerms() public {
        bytes memory terms = abi.encodePacked(abi.encode(wallet, collection, CAP, address(0), LINK, DEPTH), bytes31(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 223));
        enforcer.getTermsInfo(terms);
    }

    function test_RevertWhen_TermsAreLongerThanTreeTerms() public {
        bytes memory terms = abi.encodePacked(_treeTerms(collection, 5, bytes32(0)), bytes1(0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 225));
        enforcer.getTermsInfo(terms);
    }

    /// The lengths signed for the enforcer v2 revert like any other: no member signed them for v3
    /// (ADR 0186).
    function test_RevertWhen_TermsHaveALengthSignedForV2() public {
        bytes[3] memory v2 = [
            abi.encode(wallet, collection, CAP),
            abi.encode(wallet, collection, CAP, dm),
            abi.encode(wallet, collection, CAP, dm, LINK)
        ];
        for (uint256 i; i < v2.length; ++i) {
            vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, v2[i].length));
            enforcer.getTermsInfo(v2[i]);
        }
    }

    /// Every length but 224 reverts (ADR 0186).
    function testFuzz_RevertWhen_TermsAreNotTreeTerms(uint256 length) public {
        length = bound(length, 0, 1024);
        vm.assume(length != 224);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, length));
        enforcer.getTermsInfo(new bytes(length));
    }

    /// The hook reads the terms as `getTermsInfo` does: an own vote through a manager link signed for
    /// v2 reverts, and so does a delegated vote through a delegation signed for v2 (ADR 0186).
    function test_RevertWhen_AVoteRedeemsALinkSignedForV2() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 128));
        _hookLink(
            abi.encode(wallet, collection, CAP, dm), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 96));
        _hook(abi.encode(wallet, collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// The contract has no default depth, and no getter for the lengths signed for v2 (ADR 0186).
    function test_AnswersNoDefaultDepthNorTheLengthsSignedForV2() public view {
        string[4] memory gone =
            ["DEFAULT_MAX_DEPTH()", "TERMS_LENGTH()", "MANAGER_TERMS_LENGTH()", "LINKED_TERMS_LENGTH()"];
        for (uint256 i; i < gone.length; ++i) {
            (bool answered,) = address(enforcer).staticcall(abi.encodeWithSignature(gone[i]));
            assertFalse(answered, gone[i]);
        }
    }

    ////////////////////////////// The delegate's manager link (spec ADR 0039) //////////////////////////////

    /// A live delegate link: the delegated vote passes and uses the delegation as before.
    function test_DelegateLink_LiveLetsTheVotePass() public {
        _toWindow();
        _mockLink(LINK, false);
        vm.expectCall(manager, abi.encodeCall(IDelegationManager.disabledDelegations, (LINK)));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// The delegate disabled its manager link: every redemption through this link stops.
    function test_RevertWhen_DelegateLinkIsDisabled() public {
        _toWindow();
        _mockLink(LINK, true);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, LINK));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// The check does not depend on who redeems, nor on the window.
    function testFuzz_RevertWhen_DelegateLinkIsDisabled_AnyRedeemer(address redeemer, uint256 at) public {
        vm.warp(bound(at, 1, type(uint64).max));
        _mockLink(LINK, true);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, LINK));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), redeemer);
    }

    /// A zero link checks nothing: the manager is not called.
    function test_DelegateLink_ZeroChecksNothing() public {
        _toWindow();
        vm.expectCall(manager, abi.encodeWithSelector(IDelegationManager.disabledDelegations.selector), 0);
        _hook(_linkedTerms(bytes32(0)), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// The link is read on the DelegationManager, the only caller (ADR 0122): another manager's
    /// state does not count.
    function test_DelegateLink_IsReadFromTheDelegationManager() public {
        _toWindow();
        _mockLink(LINK, false);
        vm.mockCall(otherManager, abi.encodeCall(IDelegationManager.disabledDelegations, (LINK)), abi.encode(true));
        _hook(_linkedTerms(LINK), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A manager link naming a delegate link keeps the voting-account check.
    function test_RevertWhen_LinkedManagerLinkIsNotFromTheVotingAccount() public {
        _mockLink(LINK, false);
        bytes memory terms = _termsOf(collection, CAP, dm, LINK);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, dm, va));
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, dm);
    }

    /// A manager link with a live or a zero delegate link is an own vote: no window, no cap, no
    /// flag.
    function test_LinkedManagerLink_OwnVotePassesWithALiveOrZeroLink() public {
        vm.warp(1);
        _mockLink(LINK, false);
        bytes memory live = _termsOf(collection, CAP, dm, LINK);
        bytes memory zero = _termsOf(collection, CAP, dm, bytes32(0));
        _hookLink(live, _args(quest, entryA), _deposit(wallet, tripleA, CAP + 1), va, dm);
        _hookLink(zero, _args(quest, entryA), _deposit(wallet, tripleA, CAP + 1), va, dm);
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    /// A manager link may carry a delegate link too; a disabled one stops the own vote.
    function test_RevertWhen_ManagerLinkCarriesADisabledDelegateLink() public {
        _mockLink(LINK, true);
        bytes memory terms = _termsOf(collection, CAP, dm, LINK);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, LINK));
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    function test_RevertWhen_TermsHaveTheWrongLength() public {
        bytes memory terms = abi.encode(wallet, collection);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTermsLength.selector, 64));
        enforcer.getTermsInfo(terms);
    }

    function test_GetArgsInfo_DecodesArgs() public view {
        QuestVoteEnforcer.Args memory a = enforcer.getArgsInfo(_args(quest, entryA));
        assertEq(a.sessionId, quest);
        assertEq(a.path.length, 2);
        assertEq(a.path[0], collection);
        assertEq(a.path[1], dao);
        assertEq(a.hopAdmins.length, 2);
        assertEq(a.hopAdmins[0], admin);
        assertEq(a.hopAdmins[1], admin);
        assertEq(a.proofs.length, 0);
        assertEq(a.entryIds.length, 1);
        assertEq(a.entryIds[0], entryA);
        assertEq(a.startsOn.timestamp, bytes(vm.toString(START)));
        assertEq(a.startsOn.admin, admin);
        assertEq(a.endsOn.timestamp, bytes(vm.toString(END)));
        assertEq(a.endsOn.admin, admin);
    }

    ////////////////////////////// Timestamp parsing (ADRs 0002, 0008) //////////////////////////////

    function test_ParseTimestamp_ReadsTheAppFormat() public view {
        assertEq(enforcer.parseTimestamp(bytes("1765152000")), 1_765_152_000);
        assertEq(enforcer.parseTimestamp(bytes("0")), 0);
        assertEq(enforcer.parseTimestamp(bytes("999999999999")), 999_999_999_999);
    }

    function testFuzz_ParseTimestamp_RoundTripsEveryDecimal(uint256 value) public view {
        value = bound(value, 0, 999_999_999_999);
        assertEq(enforcer.parseTimestamp(bytes(vm.toString(value))), value);
    }

    function test_RevertWhen_TimestampIsEmpty() public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, bytes("")));
        enforcer.parseTimestamp(bytes(""));
    }

    function test_RevertWhen_TimestampIsTooLong() public {
        bytes memory data = bytes("1000000000000");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    function test_RevertWhen_TimestampIsAnIpfsDate() public {
        bytes memory data = bytes("ipfs://bafkreia5pxdiyuoulazen3inje7h75qgtkdmrr4dny653bujkmz7vwbbna");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    function test_RevertWhen_TimestampIsAnIsoDate() public {
        bytes memory data = bytes("2026-12-08");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    /// Any byte outside '0'-'9', anywhere in an otherwise valid text, is refused. The bad byte
    /// is drawn from the 246 non-digits directly (no `assume`).
    function testFuzz_RevertWhen_TimestampHasANonDigit(uint8 position, uint8 badSeed) public {
        uint256 index = bound(badSeed, 0, 245);
        bytes1 bad = bytes1(uint8(index < 0x30 ? index : index + 10));
        bytes memory data = bytes("1765152000");
        data[bound(position, 0, data.length - 1)] = bad;
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    /// Exhaustive: each of the 246 non-digit bytes is refused, alone and after a valid digit.
    function test_ParseTimestamp_RejectsEachOfThe246NonDigits() public {
        uint256 rejected;
        for (uint256 b; b < 256; ++b) {
            if (b >= 0x30 && b <= 0x39) continue;
            // forge-lint: disable-next-line(unsafe-typecast) - the loop keeps b below 256
            bytes1 nonDigit = bytes1(uint8(b));
            bytes memory alone = abi.encodePacked(nonDigit);
            bytes memory trailing = abi.encodePacked("1", nonDigit);
            vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, alone));
            enforcer.parseTimestamp(alone);
            vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, trailing));
            enforcer.parseTimestamp(trailing);
            ++rejected;
        }
        assertEq(rejected, 246);
    }

    /// Oracle: every string of 1 to 12 digits, leading zeros included, parses to what Foundry's
    /// independent decimal parser (`vm.parseUint`) reads, and stays below 10^length (the
    /// overflow bound: at most 10^12 - 1).
    function testFuzz_ParseTimestamp_MatchesTheDecimalOracle(uint256 lengthSeed, uint256 digitsSeed) public view {
        uint256 length = bound(lengthSeed, 1, 12);
        bytes memory data = new bytes(length);
        for (uint256 i; i < length; ++i) {
            data[i] = bytes1(uint8(0x30 + uint256(keccak256(abi.encode(digitsSeed, i))) % 10));
        }
        uint256 parsed = enforcer.parseTimestamp(data);
        assertEq(parsed, vm.parseUint(string(data)), "differs from the oracle");
        assertLt(parsed, 10 ** length, "above the length bound");
    }

    /// Totality on arbitrary bytes: the parser either returns the oracle's value for a 1-12
    /// digit text, or reverts with exactly `InvalidTimestamp(data)`; never another error.
    function testFuzz_ParseTimestamp_IsTotalOnArbitraryBytes(bytes memory data) public view {
        bool wellFormed = data.length >= 1 && data.length <= 12;
        for (uint256 i; wellFormed && i < data.length; ++i) {
            wellFormed = data[i] >= 0x30 && data[i] <= 0x39;
        }
        try enforcer.parseTimestamp(data) returns (uint256 parsed) {
            assertTrue(wellFormed, "accepted a malformed text");
            assertEq(parsed, vm.parseUint(string(data)));
        } catch (bytes memory reason) {
            assertFalse(wellFormed, "refused a well-formed text");
            assertEq(reason, abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        }
    }

    /// Any all-digit text longer than 12 bytes is refused: the length bound, not the digit check.
    function testFuzz_RevertWhen_TimestampIsLongerThanTheBound(uint256 extra) public {
        uint256 length = bound(extra, 13, 80);
        bytes memory data = new bytes(length);
        for (uint256 i; i < length; ++i) {
            data[i] = "9";
        }
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, data));
        enforcer.parseTimestamp(data);
    }

    ////////////////////////////// Check 1: the execution //////////////////////////////

    // Checks 1 to 3 hold for every vote. The tests of these three sections run them on a delegated
    // vote inside the window: each fixture passes but for the one defect its test names.

    function test_RevertWhen_ModeIsBatch() public {
        _toWindow();
        ModeCode mode = ModeLib.encode(CALLTYPE_BATCH, EXECTYPE_DEFAULT, MODE_DEFAULT, ModePayload.wrap(0x00));
        bytes memory terms = _terms();
        bytes memory args = _args(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidExecutionMode.selector, mode));
        vm.prank(manager);
        enforcer.beforeHook(terms, args, mode, exec, HASH, address(0), delegate);
    }

    function test_RevertWhen_ModeIsTry() public {
        _toWindow();
        ModeCode mode = ModeLib.encode(CALLTYPE_SINGLE, EXECTYPE_TRY, MODE_DEFAULT, ModePayload.wrap(0x00));
        bytes memory terms = _terms();
        bytes memory args = _args(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidExecutionMode.selector, mode));
        vm.prank(manager);
        enforcer.beforeHook(terms, args, mode, exec, HASH, address(0), delegate);
    }

    function test_RevertWhen_TargetIsNotTheVault() public {
        _toWindow();
        address other = makeAddr("otherTarget");
        bytes memory exec =
            abi.encodePacked(other, STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, tripleA, CURVE_ID, 0)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTarget.selector, other));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_MethodIsNotAVote() public {
        _toWindow();
        bytes memory exec = _exec(0, abi.encodeCall(IMultiVault.approve, (delegate, 3)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidMethod.selector, IMultiVault.approve.selector));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_DepositReceiverIsNotTheWallet() public {
        _toWindow();
        bytes memory exec = _deposit(delegate, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, delegate, wallet));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// The receiver is read from a redemption too, and checked before its method is refused.
    function test_RevertWhen_RedeemReceiverIsNotTheWallet() public {
        _toWindow();
        bytes memory exec = _redeem(delegate, tripleA);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, delegate, wallet));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_BatchReceiverIsNotTheWallet() public {
        _toWindow();
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, delegate, 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, delegate, wallet));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_BatchIsEmpty() public {
        _toWindow();
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, wallet, 0);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.TermCountOutOfRange.selector, 0));
        _hook(_terms(), _argsN(0), exec, delegate);
    }

    function testFuzz_RevertWhen_BatchHasMoreThan32Terms(uint256 count) public {
        count = bound(count, 33, 64);
        _toWindow();
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, wallet, count);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.TermCountOutOfRange.selector, count));
        _hook(_terms(), _argsN(count), exec, delegate);
    }

    function test_Delegate_BatchOf32TermsPasses() public {
        _toWindow();
        _hook(_terms(), _argsN(32), _batch(IMultiVault.depositBatch.selector, wallet, 32), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    function test_RevertWhen_ArgsNameFewerEntriesThanTermIds() public {
        _toWindow();
        bytes memory exec = _batch(IMultiVault.depositBatch.selector, wallet, 2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ArgsLengthMismatch.selector, 1, 2));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    ////////////////////////////// Check 2: entries //////////////////////////////

    /// A vote AGAINST an entry deposits on its counter-triple.
    function test_Delegate_CounterTriplePasses() public {
        _toWindow();
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, counterA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    function test_RevertWhen_TermIsNotTheEntryTriple() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnEntry.selector, tripleB, entryA, quest));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// Entries keep `best of` (ADR 0134): `(entry, is subdomain of, quest)` is no entry.
    function test_RevertWhen_TermLinksTheEntryBySubdomainOf() public {
        _toWindow();
        bytes32 term = vault.calculateTripleId(entryA, subdomainOf, quest);
        vault.setTermCreated(term, true);
        bytes memory exec = _deposit(wallet, term, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnEntry.selector, term, entryA, quest));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function testFuzz_RevertWhen_TermIsArbitrary(bytes32 termId) public {
        vm.assume(termId != tripleA && termId != counterA);
        _toWindow();
        bytes memory exec = _deposit(wallet, termId, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnEntry.selector, termId, entryA, quest));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    ////////////////////////////// Check 3: the path (ADRs 0134, 0150, 0154) //////////////////////////////

    /// `outsideQuest` with an admin-held schedule, so a link up the tree is all a vote on it lacks.
    function _scheduleOutsideQuest() internal returns (bytes32 term) {
        _schedule(outsideQuest, START, END, admin);
        term = vault.calculateTripleId(entryA, bestOf, outsideQuest);
    }

    /// A domain added after the deployment, as the Safe adds one (ADR 0150): `budget` hangs from the
    /// DAO and `round` from `budget`, both links and the round's schedule held by the admin. Returns
    /// the term id of `(entryA, best of, round)`.
    function _addBudget() internal returns (bytes32 term) {
        _link(budget, isDomainOf, dao, admin);
        _link(round, subdomainOf, budget, admin);
        _schedule(round, START, END, admin);
        term = vault.calculateTripleId(entryA, bestOf, round);
    }

    /// The path from `round` up to the DAO.
    function _budgetPath() internal view returns (bytes32[] memory) {
        return _two(budget, dao);
    }

    /// The args of a vote on `round` with its schedule and the path to the DAO.
    function _roundArgs() internal view returns (bytes memory) {
        return _argsPath(round, _one(entryA), _witness(START, admin), _witness(END, admin), _budgetPath());
    }

    function _list(address account) internal pure returns (address[] memory list) {
        list = new address[](1);
        list[0] = account;
    }

    /// A proposal, `(proposal, best of, collection)` alone, with an admin-held schedule: it hangs
    /// from nothing (ADR 0134). Returns the term id of `(entryA, best of, proposal)`.
    function _scheduleProposal() internal returns (bytes32 proposal, bytes32 term) {
        proposal = keccak256("proposal fixture");
        vault.setTermCreated(vault.calculateTripleId(proposal, bestOf, collection), true);
        _schedule(proposal, START, END, admin);
        term = vault.calculateTripleId(entryA, bestOf, proposal);
    }

    /// Every link checks the path from the session up to the DAO: `is subdomain of` to the quests,
    /// then `is domain of` to the DAO (ADR 0154).
    function test_Path_RunsFromTheSessionUpToTheDao() public {
        _toWindow();
        vm.expectCall(address(vault), abi.encodeCall(IMultiVault.calculateTripleId, (quest, subdomainOf, collection)));
        vm.expectCall(address(vault), abi.encodeCall(IMultiVault.calculateTripleId, (collection, isDomainOf, dao)));
        _delegateVote();
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// A link on the session itself still checks the path to the DAO, unlike Mission 10's
    /// `GraphDomainScope` (ADR 0154).
    function test_Path_ALinkOnTheSessionChecksThePathToTheDao() public {
        _toWindow();
        vm.expectCall(address(vault), abi.encodeCall(IMultiVault.calculateTripleId, (collection, isDomainOf, dao)));
        _hook(_termsWith(quest, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// A manager link scoped to one quest: the owner's own votes there. The delegated twin is
    /// `test_Delegate_DomainEqualToTheQuestPasses`.
    function test_OwnVote_DomainEqualToTheQuestPasses() public {
        _hookLink(_managerTerms(quest, CAP), _argsWithoutSchedule(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    /// The link's domain may be anywhere on the path: the session, the quests or the DAO.
    function test_Path_TheLinksDomainIsFoundAnywhereOnIt() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        _hookAs(manager, keccak256("on the session"), _termsWith(quest, CAP), _args(quest, entryA), exec, delegate);
        _hookAs(manager, keccak256("on the quests"), _termsWith(collection, CAP), _args(quest, entryA), exec, delegate);
        _hookAs(manager, keccak256("on the DAO"), _termsWith(dao, CAP), _args(quest, entryA), exec, delegate);
    }

    /// A domain the Safe adds after the deployment votes at once, with no upgrade and no new
    /// signature (ADR 0150): the same delegation on the DAO, refused before, passes after.
    function test_Path_ADomainAddedAfterTheDeploymentVotesAtOnce() public {
        _toWindow();
        bytes memory terms = _termsWith(dao, CAP);
        bytes memory exec = _deposit(wallet, vault.calculateTripleId(entryA, bestOf, round), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, round, subdomainOf, budget));
        _hook(terms, _roundArgs(), exec, delegate);

        _addBudget();
        _hook(terms, _roundArgs(), exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, round));
        assertFalse(enforcer.isUsed(manager, HASH, quest), "the flag is per scheduled domain");
    }

    /// The budget's path does not cross the quests, and no path through the quests reaches a round.
    function test_RevertWhen_TheQuestsDelegationVotesInTheBudget() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, _addBudget(), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, collection));
        _hook(_terms(), _roundArgs(), exec, delegate);

        bytes memory throughTheQuests =
            _argsPath(round, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath());
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, round, subdomainOf, collection));
        _hook(_terms(), throughTheQuests, exec, delegate);
    }

    /// Each hop names its own listed admin.
    function test_Path_EachHopNamesItsOwnAdmin() public {
        _toWindow();
        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        bytes32 top = vault.calculateTripleId(collection, isDomainOf, dao);
        vault.setShares(admin, top, CURVE_ID, 0);
        vault.setShares(otherAdmin, top, CURVE_ID, 1);
        address[] memory admins = new address[](2);
        admins[0] = admin;
        admins[1] = otherAdmin;
        bytes memory args = _argsRaw(
            quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), admins, new bytes32[][](0)
        );
        _hook(_termsWith(dao, CAP), args, _deposit(wallet, tripleA, STAKE), delegate);

        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, top, admin));
        _hook(_termsWith(dao, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    function test_RevertWhen_QuestHangsFromNoDomain() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, _scheduleOutsideQuest(), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, outsideQuest, subdomainOf, collection));
        _hook(_terms(), _args(outsideQuest, entryA), exec, delegate);
    }

    /// A proposal becomes a scheduled domain of the quests once an admin schedules it and holds
    /// `(proposal, is subdomain of, collection)` (ADRs 0134, 0150). The link alone, which anyone can
    /// create, opens nothing.
    function test_Delegate_AProposalVotesOnlyOnceAnAdminHoldsItsLink() public {
        _toWindow();
        (bytes32 proposal, bytes32 term) = _scheduleProposal();
        bytes memory exec = _deposit(wallet, term, STAKE);
        bytes memory args = _args(proposal, entryA);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, proposal, subdomainOf, collection));
        _hook(_terms(), args, exec, delegate);

        bytes32 link = vault.calculateTripleId(proposal, subdomainOf, collection);
        vault.setTermCreated(link, true);
        vault.setVaultType(link, 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, link, admin));
        _hook(_terms(), args, exec, delegate);

        vault.setShares(admin, link, CURVE_ID, 1);
        _hook(_terms(), args, exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, proposal));
    }

    /// The case ADR 0154 closes: a link naming a proposal itself, with the proposal's own dates,
    /// does not vote on it while no admin's link hangs it from the DAO.
    function test_RevertWhen_ALinkNamingAProposalVotesOnIt() public {
        _toWindow();
        (bytes32 proposal, bytes32 term) = _scheduleProposal();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, proposal, subdomainOf, collection));
        _hook(_termsWith(proposal, CAP), _args(proposal, entryA), _deposit(wallet, term, STAKE), delegate);
    }

    /// The owner's own vote meets the same rule, whatever its manager link names: no vote through
    /// the enforcer reaches a proposal.
    function test_RevertWhen_OwnVoteIsOnAProposal() public {
        (bytes32 proposal, bytes32 term) = _scheduleProposal();
        bytes memory exec = _deposit(wallet, term, STAKE);
        bytes memory args = _argsWithoutSchedule(proposal, entryA);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, proposal, subdomainOf, collection));
        _hookLink(_managerTerms(collection, CAP), args, exec, va, dm);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, proposal, subdomainOf, collection));
        _hookLink(_managerTerms(proposal, CAP), args, exec, va, dm);
    }

    /// The DAO reaches no further than the admins' links: a quest hanging from nothing is outside it.
    function test_RevertWhen_DaoDomainVotesOnAQuestHangingFromNothing() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, _scheduleOutsideQuest(), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, outsideQuest, subdomainOf, collection));
        _hook(_termsWith(dao, CAP), _args(outsideQuest, entryA), exec, delegate);
    }

    /// The DAO scheduled as a session is its own root: its path is empty.
    function test_Path_IsEmptyWhenTheSessionIsTheDao() public {
        _toWindow();
        _schedule(dao, START, END, admin);
        bytes memory args =
            _argsPath(dao, _one(entryA), _witness(START, admin), _witness(END, admin), new bytes32[](0));
        _hook(_termsWith(dao, CAP), args, _deposit(wallet, vault.calculateTripleId(entryA, bestOf, dao), STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, dao));
    }

    /// A path that stops below the DAO is refused, even when it reaches the link's domain.
    function test_RevertWhen_PathStopsBelowTheDao() public {
        _toWindow();
        bytes32[] memory toTheQuests = new bytes32[](1);
        toTheQuests[0] = collection;
        bytes memory args = _argsPath(quest, _one(entryA), _witness(START, admin), _witness(END, admin), toTheQuests);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.PathEndMismatch.selector, collection, dao));
        _hook(_terms(), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// An empty path ends at the session, which is not the DAO: a link on the session still gives the
    /// path (ADR 0154).
    function test_RevertWhen_PathIsEmptyAndTheSessionIsNotTheDao() public {
        _toWindow();
        bytes memory args =
            _argsPath(quest, _one(entryA), _witness(START, admin), _witness(END, admin), new bytes32[](0));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.PathEndMismatch.selector, quest, dao));
        _hook(_termsWith(quest, CAP), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    function testFuzz_RevertWhen_PathEndsAnywhereButTheDao(bytes32 end) public {
        vm.assume(end != dao);
        _toWindow();
        bytes memory args = _argsPath(quest, _one(entryA), _witness(START, admin), _witness(END, admin), _two(collection, end));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.PathEndMismatch.selector, end, dao));
        _hook(_terms(), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A path longer than `MAX_PATH_HOPS` is refused before any link is read.
    function testFuzz_RevertWhen_PathIsLongerThanTheMost(uint256 hopsSeed) public {
        uint256 hops = bound(hopsSeed, enforcer.MAX_PATH_HOPS() + 1, 64);
        _toWindow();
        bytes memory args = _argsPath(quest, _one(entryA), _witness(START, admin), _witness(END, admin), new bytes32[](hops));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.PathTooLong.selector, hops, enforcer.MAX_PATH_HOPS()));
        _hook(_termsWith(dao, CAP), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A link whose domain is off the path covers nothing on it.
    function test_RevertWhen_TheLinksDomainIsNotOnThePath() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, topic));
        _hook(_termsWith(topic, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    function testFuzz_RevertWhen_TheLinksDomainIsAnyTermOffThePath(bytes32 domainId) public {
        vm.assume(domainId != quest && domainId != collection && domainId != dao);
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, domainId));
        _hook(_termsWith(domainId, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// Only the DAO's own term id is the root: its counter-triple is another term, on no path.
    function test_RevertWhen_DomainIsTheDaosCounterTriple() public {
        _toWindow();
        bytes32 counter = vault.getCounterIdFromTripleId(dao);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, counter));
        _hook(_termsWith(counter, CAP), _args(quest, entryA), exec, delegate);

        bytes memory toTheCounter =
            _argsPath(quest, _one(entryA), _witness(START, admin), _witness(END, admin), _two(collection, counter));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.PathEndMismatch.selector, counter, dao));
        _hook(_termsWith(counter, CAP), toTheCounter, exec, delegate);
    }

    /// A hop to the DAO is `is domain of` (ADR 0134): `is subdomain of` to the DAO, even held by an
    /// admin, is no link of the tree.
    function test_RevertWhen_TheHopToTheDaoIsASubdomainLink() public {
        _toWindow();
        _link(budget, subdomainOf, dao, admin);
        _link(round, subdomainOf, budget, admin);
        _schedule(round, START, END, admin);
        bytes memory exec = _deposit(wallet, vault.calculateTripleId(entryA, bestOf, round), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, budget, isDomainOf, dao));
        _hook(_termsWith(dao, CAP), _roundArgs(), exec, delegate);
    }

    /// Below a domain a hop is `is subdomain of`: `is domain of` there, even held by an admin, is no
    /// link of the tree.
    function test_RevertWhen_AHopBelowADomainIsADomainLink() public {
        _toWindow();
        _link(budget, isDomainOf, dao, admin);
        _link(round, isDomainOf, budget, admin);
        _schedule(round, START, END, admin);
        bytes memory exec = _deposit(wallet, vault.calculateTripleId(entryA, bestOf, round), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, round, subdomainOf, budget));
        _hook(_termsWith(dao, CAP), _roundArgs(), exec, delegate);
    }

    /// The vault must report the link as a positive triple, as for a schedule triple.
    function test_RevertWhen_LinkIsNotAPositiveTriple() public {
        _toWindow();
        bytes32 link = vault.calculateTripleId(quest, subdomainOf, collection);
        vault.setVaultType(link, 2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotATriple.selector, link));
        _delegateVote();
    }

    /// Anyone can create a link: one no admin holds shapes nothing (ADR 0150).
    function test_RevertWhen_NoAdminHoldsTheLink() public {
        _toWindow();
        _link(topic, isDomainOf, dao, admin);
        bytes32 link = vault.calculateTripleId(quest, subdomainOf, topic);
        bytes memory args = _argsPath(quest, _one(entryA), _witness(START, admin), _witness(END, admin), _two(topic, dao));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, link, admin));
        _hook(_termsWith(topic, CAP), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A stranger holding the link counts for nothing: the hop's admin must be listed.
    function test_RevertWhen_HopAdminIsNotListed() public {
        _toWindow();
        _link(topic, isDomainOf, dao, admin);
        bytes32 link = vault.calculateTripleId(quest, subdomainOf, topic);
        vault.setShares(stranger, link, CURVE_ID, 1);
        address[] memory admins = new address[](2);
        admins[0] = stranger;
        admins[1] = admin;
        bytes memory args = _argsRaw(
            quest, _one(entryA), _witness(START, admin), _witness(END, admin), _two(topic, dao), admins, new bytes32[][](0)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, stranger));
        _hook(_termsWith(topic, CAP), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// Delisting an admin withdraws their links from the next vote on (ADR 0133).
    function test_RevertWhen_TheLinksAdminWasRemoved() public {
        _toWindow();
        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        _link(quest, subdomainOf, topic, otherAdmin);
        _link(topic, isDomainOf, dao, admin);
        address[] memory admins = new address[](2);
        admins[0] = otherAdmin;
        admins[1] = admin;
        bytes memory args = _argsRaw(
            quest, _one(entryA), _witness(START, admin), _witness(END, admin), _two(topic, dao), admins, new bytes32[][](0)
        );
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        _hook(_termsWith(topic, CAP), args, exec, delegate);

        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, false);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, otherAdmin));
        _hookAs(manager, OTHER_HASH, _termsWith(topic, CAP), args, exec, delegate);
    }

    /// Shares on another curve than the default do not hold the link (ADR 0128).
    function test_RevertWhen_LinkIsHeldOnAnotherCurveOnly() public {
        _toWindow();
        bytes32 link = vault.calculateTripleId(quest, subdomainOf, collection);
        vault.setShares(admin, link, CURVE_ID, 0);
        vault.setShares(admin, link, CURVE_ID + 1, 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, link, admin));
        _delegateVote();
    }

    /// The link to the DAO counts for a link on the session too: unheld, it stops every vote under
    /// it (ADR 0154).
    function test_RevertWhen_TheLinkToTheDaoIsNoLongerHeld() public {
        _toWindow();
        bytes32 top = vault.calculateTripleId(collection, isDomainOf, dao);
        vault.setShares(admin, top, CURVE_ID, 0);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, top, admin));
        _hook(_termsWith(quest, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, top, admin));
        _hookLink(_managerTerms(quest, CAP), _argsWithoutSchedule(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    function test_RevertWhen_HopAdminsAreFewerThanTheHops() public {
        _toWindow();
        bytes memory args = _argsRaw(
            quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _list(admin), new bytes32[][](0)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.HopAdminsMismatch.selector, 1, 2));
        _hook(_termsWith(dao, CAP), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    function test_RevertWhen_HopAdminsAreMoreThanTheHops() public {
        _toWindow();
        bytes memory args = _argsRaw(
            quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(3), new bytes32[][](0)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.HopAdminsMismatch.selector, 3, 2));
        _hook(_terms(), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    ////////////////////////////// The depth (ADR 0153) //////////////////////////////

    /// A fresh session `levels` admin-held links below the quests, scheduled by the admin, and its
    /// path up to the DAO: `levels + 1` hops. Returns the session and its path.
    function _deepTree(uint256 levels) internal returns (bytes32 session, bytes32[] memory path) {
        session = keccak256(abi.encode("deep session", levels));
        path = new bytes32[](levels + 1);
        bytes32 child = session;
        for (uint256 i; i < levels; ++i) {
            bytes32 parent = i == levels - 1 ? collection : keccak256(abi.encode("deep domain", levels, i));
            _link(child, subdomainOf, parent, admin);
            path[i] = parent;
            child = parent;
        }
        path[levels] = dao;
        _schedule(session, START, END, admin);
    }

    /// Hooks a vote on `session` by `path` under `terms`, expecting `reason` when it is not empty.
    function _deepVote(bytes memory terms, bytes32 session, bytes32[] memory path, bytes memory reason) internal {
        bytes memory args = _argsPath(session, _one(entryA), _witness(START, admin), _witness(END, admin), path);
        bytes memory exec = _deposit(wallet, vault.calculateTripleId(entryA, bestOf, session), STAKE);
        if (reason.length != 0) vm.expectRevert(reason);
        _hook(terms, args, exec, delegate);
    }

    /// Depth 0 covers the domain only (Mission 10's "that domain only").
    function test_Depth_ZeroCoversTheDomainOnly() public {
        _toWindow();
        _hook(_treeTerms(quest, 0, bytes32(0)), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.SessionTooDeep.selector, 1, 0));
        _hook(_treeTerms(collection, 0, bytes32(0)), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A link signed at depth 5 reaches 5 levels below its domain, not 6 (ADR 0153).
    function test_Depth_FiveReachesFiveLevelsNotSix() public {
        _toWindow();
        (bytes32 five, bytes32[] memory toFive) = _deepTree(5);
        _deepVote(_terms(), five, toFive, "");
        (bytes32 six, bytes32[] memory toSix) = _deepTree(6);
        _deepVote(_terms(), six, toSix, abi.encodeWithSelector(QuestVoteEnforcer.SessionTooDeep.selector, 6, 5));
    }

    /// A manager link's depth bounds the owner's own votes too: signed at depth 5 on the DAO, as on
    /// 1155 (ADR 0152), it leaves a session 6 levels below the DAO out of reach.
    function test_Depth_AManagerLinkBoundsTheOwnVote() public {
        (bytes32 four, bytes32[] memory toFour) = _deepTree(4);
        (bytes32 five, bytes32[] memory toFive) = _deepTree(5);
        QuestVoteEnforcer.ScheduleWitness memory none;
        _hookLink(
            _managerTerms(dao, CAP),
            _argsPath(four, _one(entryA), none, none, toFour),
            _deposit(wallet, vault.calculateTripleId(entryA, bestOf, four), STAKE),
            va,
            dm
        );
        bytes memory exec = _deposit(wallet, vault.calculateTripleId(entryA, bestOf, five), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.SessionTooDeep.selector, 6, 5));
        _hookLink(_managerTerms(dao, CAP), _argsPath(five, _one(entryA), none, none, toFive), exec, va, dm);
    }

    /// A manager link signed at the most, `MAX_PATH_HOPS`, reaches a session 8 levels below the DAO
    /// (ADR 0153).
    function test_Depth_TheMostReachesEightLevels() public {
        (bytes32 seven, bytes32[] memory toSeven) = _deepTree(7);
        assertEq(toSeven.length, enforcer.MAX_PATH_HOPS());
        QuestVoteEnforcer.ScheduleWitness memory none;
        bytes memory args = _argsPath(seven, _one(entryA), none, none, toSeven);
        bytes memory terms = abi.encode(wallet, dao, CAP, dm, bytes32(0), enforcer.MAX_PATH_HOPS(), bytes32(0));
        _hookLink(terms, args, _deposit(wallet, vault.calculateTripleId(entryA, bestOf, seven), STAKE), va, dm);
    }

    /// A vote passes exactly when the session lies within the signed depth below the link's domain.
    function testFuzz_Depth_AVotePassesExactlyWithinTheDepth(uint256 depthSeed, uint256 levelsSeed) public {
        uint256 depth = bound(depthSeed, 0, 8);
        uint256 levels = bound(levelsSeed, 1, 7);
        _toWindow();
        (bytes32 session, bytes32[] memory path) = _deepTree(levels);
        bytes memory reason =
            levels > depth ? abi.encodeWithSelector(QuestVoteEnforcer.SessionTooDeep.selector, levels, depth) : bytes("");
        _deepVote(_treeTerms(collection, depth, bytes32(0)), session, path, reason);
    }

    ////////////////////////////// The snapshot root (ADRs 0151, 0154) //////////////////////////////

    /// A leaf: the link's id hashed twice, as OpenZeppelin's `StandardMerkleTree` hashes one `bytes32`.
    function _leaf(bytes32 link) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(link))));
    }

    /// OpenZeppelin's `MerkleProof` pair: sorted, then hashed.
    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    function _proof(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory proof) {
        proof = new bytes32[](2);
        proof[0] = a;
        proof[1] = b;
    }

    /// The tree under the DAO as the app snapshots it at signing: the three links the admin holds,
    /// quest and otherQuest to the quests, the quests to the DAO. Root `((l1, l2), l3)`.
    function _snapshot()
        internal
        view
        returns (bytes32 root, bytes32 l1, bytes32 l2, bytes32 l3)
    {
        l1 = _leaf(vault.calculateTripleId(quest, subdomainOf, collection));
        l2 = _leaf(vault.calculateTripleId(collection, isDomainOf, dao));
        l3 = _leaf(vault.calculateTripleId(otherQuest, subdomainOf, collection));
        root = _pair(_pair(l1, l2), l3);
    }

    /// The args of a vote on `quest` up to the DAO, with each hop's proof under `_snapshot()`.
    function _snapshotArgs() internal view returns (bytes memory) {
        (, bytes32 l1, bytes32 l2, bytes32 l3) = _snapshot();
        bytes32[][] memory proofs = new bytes32[][](2);
        proofs[0] = _proof(l2, l3);
        proofs[1] = _proof(l1, l3);
        return _argsRaw(quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(2), proofs);
    }

    function test_Snapshot_APathOfLinksInTheRootPasses() public {
        _toWindow();
        (bytes32 root,,,) = _snapshot();
        _hook(_treeTerms(dao, 5, root), _snapshotArgs(), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// The test the Mission 11 brief asks for (ADR 0151): a domain added after the signature
    /// counts for nothing under the snapshot, and is covered at once on the live tree.
    function test_RevertWhen_ADomainAddedAfterTheSnapshotIsVotedIn() public {
        _toWindow();
        (bytes32 root,,,) = _snapshot();
        bytes32 term = _addBudget();
        bytes32[][] memory proofs = new bytes32[][](2);
        proofs[0] = new bytes32[](0);
        proofs[1] = new bytes32[](0);
        bytes memory args = _argsRaw(
            round, _one(entryA), _witness(START, admin), _witness(END, admin), _budgetPath(), _hopAdmins(2), proofs
        );
        bytes memory exec = _deposit(wallet, term, STAKE);
        bytes32 added = vault.calculateTripleId(round, subdomainOf, budget);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotInSnapshot.selector, added, root));
        _hook(_treeTerms(dao, 5, root), args, exec, delegate);

        _hook(_treeTerms(dao, 5, bytes32(0)), args, exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, round));
    }

    /// The hop into the delegation's domain is proven too, not only the hops further down: a quest
    /// filed under the quests after the signature counts for nothing under the snapshot, and is
    /// covered at once on the live tree (ADR 0151, finding D-2).
    function test_RevertWhen_AQuestFiledAfterTheSnapshotIsVotedIn() public {
        _toWindow();
        bytes32 l1 = _leaf(vault.calculateTripleId(quest, subdomainOf, collection));
        bytes32 l3 = _leaf(vault.calculateTripleId(otherQuest, subdomainOf, collection));
        bytes32 root = _pair(l1, l3);
        bytes32 filed = keccak256("quest filed after the snapshot");
        bytes32 added = _link(filed, subdomainOf, collection, admin);
        _schedule(filed, START, END, admin);
        bytes32[][] memory proofs = new bytes32[][](1);
        proofs[0] = new bytes32[](1);
        proofs[0][0] = l3;
        bytes memory args =
            _argsRaw(filed, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(2), proofs);
        bytes memory exec = _deposit(wallet, vault.calculateTripleId(entryA, bestOf, filed), STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotInSnapshot.selector, added, root));
        _hook(_treeTerms(collection, 5, root), args, exec, delegate);

        _hook(_treeTerms(collection, 5, bytes32(0)), args, exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, filed));
    }

    /// The hops above the link's domain place it in the tree and are read on the live tree only: a
    /// delegation on the quests snapshots the links under the quests, not the link to the DAO
    /// (ADR 0154).
    function test_Snapshot_TheHopsAboveTheDomainCountOnTheLiveTree() public {
        _toWindow();
        bytes32 l1 = _leaf(vault.calculateTripleId(quest, subdomainOf, collection));
        bytes32 l3 = _leaf(vault.calculateTripleId(otherQuest, subdomainOf, collection));
        bytes32 root = _pair(l1, l3);
        bytes32[][] memory proofs = new bytes32[][](1);
        proofs[0] = new bytes32[](1);
        proofs[0][0] = l3;
        bytes memory args =
            _argsRaw(quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(2), proofs);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        _hook(_treeTerms(collection, 5, root), args, exec, delegate);

        bytes32 top = vault.calculateTripleId(collection, isDomainOf, dao);
        vault.setShares(admin, top, CURVE_ID, 0);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, top, admin));
        _hookAs(manager, OTHER_HASH, _treeTerms(collection, 5, root), args, exec, delegate);
    }

    /// A proof that does not lead to the root fails, even for a link inside it.
    function test_RevertWhen_AProofIsWrong() public {
        _toWindow();
        (bytes32 root, bytes32 l1,, bytes32 l3) = _snapshot();
        bytes32[][] memory proofs = new bytes32[][](2);
        proofs[0] = _proof(l3, l1);
        proofs[1] = _proof(l1, l3);
        bytes memory args =
            _argsRaw(quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(2), proofs);
        bytes32 first = vault.calculateTripleId(quest, subdomainOf, collection);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotInSnapshot.selector, first, root));
        _hook(_treeTerms(dao, 5, root), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    function test_RevertWhen_ProofsAreFewerThanTheHopsBelowTheDomain() public {
        _toWindow();
        (bytes32 root,,,) = _snapshot();
        bytes memory args = _argsRaw(
            quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(2), new bytes32[][](1)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ProofsMismatch.selector, 1, 2));
        _hook(_treeTerms(dao, 5, root), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// One proof per hop below the domain, no more: a proof for the hop above it is refused.
    function test_RevertWhen_ProofsCoverAHopAboveTheDomain() public {
        _toWindow();
        (bytes32 root,,,) = _snapshot();
        bytes memory args = _argsRaw(
            quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(2), new bytes32[][](2)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ProofsMismatch.selector, 2, 1));
        _hook(_treeTerms(collection, 5, root), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// The snapshot adds to the live checks: a link of the root no admin holds any more stops counting.
    function test_RevertWhen_ALinkOfTheSnapshotIsNoLongerHeld() public {
        _toWindow();
        (bytes32 root,,,) = _snapshot();
        bytes32 top = vault.calculateTripleId(collection, isDomainOf, dao);
        vault.setShares(admin, top, CURVE_ID, 0);
        bytes memory args = _snapshotArgs();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, top, admin));
        _hook(_treeTerms(dao, 5, root), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// On the live tree the proofs are not read.
    function test_Snapshot_ProofsAreReadOnlyUnderARoot() public {
        _toWindow();
        bytes32[][] memory junk = new bytes32[][](3);
        bytes memory args =
            _argsRaw(quest, _one(entryA), _witness(START, admin), _witness(END, admin), _questPath(), _hopAdmins(2), junk);
        _hook(_treeTerms(dao, 5, bytes32(0)), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A vote in the link's own domain has no hop below it, so no hop is proven under the root there,
    /// whatever the root and the depth signed, and the vote takes no proof. A link signed at depth 0
    /// covers that domain only: nothing is ever proven under its root (ADRs 0151, 0187).
    function testFuzz_Snapshot_NoHopIsProvenOnTheLinksOwnDomain(bytes32 root, uint256 maxDepth) public {
        vm.assume(root != bytes32(0));
        maxDepth = bound(maxDepth, 0, enforcer.MAX_PATH_HOPS());
        _toWindow();
        _hook(_treeTerms(quest, maxDepth, root), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// There, one proof is one too many.
    function test_RevertWhen_AVoteInTheLinksOwnDomainCarriesAProof() public {
        _toWindow();
        (bytes32 root,,,) = _snapshot();
        bytes memory args = _argsRaw(
            quest,
            _one(entryA),
            _witness(START, admin),
            _witness(END, admin),
            _questPath(),
            _hopAdmins(2),
            new bytes32[][](1)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ProofsMismatch.selector, 1, 0));
        _hook(_treeTerms(quest, 0, root), args, _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// The root stands in for no hop above the link's domain: each still counts on the live tree.
    function test_RevertWhen_ALinkAboveADomainSignedAtDepthZeroIsNoLongerHeld() public {
        _toWindow();
        (bytes32 root,,,) = _snapshot();
        bytes32 above = vault.calculateTripleId(quest, subdomainOf, collection);
        vault.setShares(admin, above, CURVE_ID, 0);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, above, admin));
        _hook(_treeTerms(quest, 0, root), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// The owner's own vote meets its manager link's root too.
    function test_RevertWhen_OwnVoteLeavesTheManagerLinksSnapshot() public {
        (bytes32 root,,,) = _snapshot();
        bytes32 term = _addBudget();
        bytes32[][] memory proofs = new bytes32[][](2);
        QuestVoteEnforcer.ScheduleWitness memory none;
        bytes memory args = _argsRaw(round, _one(entryA), none, none, _budgetPath(), _hopAdmins(2), proofs);
        bytes memory terms = abi.encode(wallet, dao, CAP, dm, bytes32(0), uint256(8), root);
        bytes32 added = vault.calculateTripleId(round, subdomainOf, budget);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotInSnapshot.selector, added, root));
        _hookLink(terms, args, _deposit(wallet, term, STAKE), va, dm);
    }

    ////////////////////////////// The wallet as redeemer: delegated (ADR 0129) //////////////////////////////

    // ADR 0129 removed the owner's path of ADR 0005 (check 4). A chain the owner's wallet redeems
    // meets every delegated rule, as any other redeemer's does.

    /// Inside the window the wallet votes once, uses the delegation and is named as its redeemer.
    function test_Wallet_VotesInTheWindowAndUsesTheDelegation() public {
        _toWindow();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(manager, HASH, quest, wallet, wallet);
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), wallet);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    function test_RevertWhen_WalletVotesTwiceOnAQuest() public {
        _toWindow();
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), wallet);
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(_terms(), _args(quest, entryB), exec, wallet);
    }

    /// The wallet shares the delegation's use with its delegate: after the delegate, it is spent.
    function test_RevertWhen_WalletVotesAfterADelegateUsedTheDelegation() public {
        _toWindow();
        _delegateVote();
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(_terms(), _args(quest, entryB), exec, wallet);
    }

    function test_RevertWhen_WalletVotesOutsideTheWindow() public {
        bytes memory args = _args(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.warp(START + OPENS - 1);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START + OPENS - 1)
        );
        _hook(_terms(), args, exec, wallet);
        vm.warp(END - CLOSES + 1);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, END - CLOSES + 1)
        );
        _hook(_terms(), args, exec, wallet);
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    function test_RevertWhen_WalletGivesNoSchedule() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, bytes("")));
        _hook(_terms(), _argsWithoutSchedule(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_WalletDepositsAboveTheCap() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, CAP + 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _hook(_terms(), _args(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_WalletDepositsOnAnotherCurve() public {
        _toWindow();
        bytes memory exec = _depositOn(tripleA, 2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 2, CURVE_ID));
        _hook(_terms(), _args(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_WalletRedeems() public {
        _toWindow();
        bytes memory exec = _redeem(wallet, tripleA);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, wallet, wallet));
        _hook(_terms(), _args(quest, entryA), exec, wallet);
    }

    function test_RevertWhen_WalletRedeemsInBatch() public {
        _toWindow();
        bytes memory exec = _batch(IMultiVault.redeemBatch.selector, wallet, 3);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, wallet, wallet));
        _hook(_terms(), _argsN(3), exec, wallet);
    }

    /// The wallet is one more redeemer: at any time and for any value, its deposit has the outcome
    /// a delegate's has, each under its own delegation, the same revert data included.
    function testFuzz_Wallet_HasTheOutcomeOfADelegate(uint256 timestamp, uint256 value) public {
        vm.warp(bound(timestamp, START - 1 days, END + 1 days));
        value = bound(value, 0, 2 * CAP);
        bytes memory args = _args(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, value);
        vm.startPrank(manager);
        (bool walletPassed, bytes memory walletReason) = address(enforcer).call(
            abi.encodeCall(QuestVoteEnforcer.beforeHook, (_terms(), args, singleMode, exec, HASH, address(0), wallet))
        );
        (bool delegatePassed, bytes memory delegateReason) = address(enforcer).call(
            abi.encodeCall(QuestVoteEnforcer.beforeHook, (_terms(), args, singleMode, exec, OTHER_HASH, address(0), delegate))
        );
        vm.stopPrank();
        assertEq(walletPassed, delegatePassed, "the wallet and a delegate differ");
        assertEq(walletReason, delegateReason, "the wallet and a delegate revert differently");
        assertEq(enforcer.isUsed(manager, HASH, quest), walletPassed, "the wallet's flag");
    }

    /// A manager link redeemed by the wallet is no own vote either: delegated rules, no flag
    /// (spec ADR 0033).
    function test_RevertWhen_WalletRedeemsTheManagerLinkBeforeTheWindow() public {
        vm.warp(START + OPENS - 1);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START + OPENS - 1)
        );
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), exec, va, wallet);
    }

    ////////////////////////////// Check 5: delegated, deposit only, curve, cap //////////////////////////////

    function test_Delegate_VotesInTheWindowAndUsesTheDelegation() public {
        _toWindow();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(manager, HASH, quest, wallet, delegate);
        _delegateVote();
        assertTrue(enforcer.isUsed(manager, HASH, quest));
        assertFalse(enforcer.isUsed(manager, HASH, otherQuest));
        assertFalse(enforcer.isUsed(otherManager, HASH, quest));
    }

    function test_Delegate_DepositsInBatchWithASplit() public {
        _toWindow();
        bytes32[] memory termIds = new bytes32[](2);
        termIds[0] = tripleA;
        termIds[1] = vault.getCounterIdFromTripleId(tripleB);
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = CURVE_ID;
        curveIds[1] = CURVE_ID;
        uint256[] memory amounts = new uint256[](2);
        amounts[0] = 0.6 ether;
        amounts[1] = 0.4 ether;
        bytes memory exec =
            _exec(CAP, abi.encodeCall(IMultiVault.depositBatch, (wallet, termIds, curveIds, amounts, new uint256[](2))));
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = entryA;
        entries[1] = entryB;
        _hook(_terms(), _argsFull(quest, entries, _witness(START, admin), _witness(END, admin)), exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    function test_RevertWhen_DelegateRedeems() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, delegate, wallet));
        _hook(_terms(), _args(quest, entryA), _redeem(wallet, tripleA), delegate);
    }

    function test_RevertWhen_DelegateRedeemsInBatch() public {
        _toWindow();
        bytes memory exec = _batch(IMultiVault.redeemBatch.selector, wallet, 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, delegate, wallet));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_DelegateDepositsOnAnotherCurve() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 2, CURVE_ID));
        _hook(_terms(), _args(quest, entryA), _depositOn(tripleA, 2), delegate);
    }

    function test_RevertWhen_DelegateBatchHasANonDefaultCurve() public {
        _toWindow();
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = CURVE_ID;
        curveIds[1] = 2;
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = entryA;
        entries[1] = entryA;
        bytes memory args = _argsFull(quest, entries, _witness(START, admin), _witness(END, admin));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 2, CURVE_ID));
        _hook(_terms(), args, _batchCurves(curveIds), delegate);
    }

    function test_RevertWhen_DelegateBatchHasFewerCurvesThanTerms() public {
        _toWindow();
        uint256[] memory curveIds = new uint256[](1);
        curveIds[0] = CURVE_ID;
        bytes32[] memory entries = new bytes32[](2);
        entries[0] = entryA;
        entries[1] = entryA;
        bytes memory args = _argsFull(quest, entries, _witness(START, admin), _witness(END, admin));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveCountMismatch.selector, 1, 2));
        _hook(_terms(), args, _batchCurves(curveIds), delegate);
    }

    /// The default curve is read live: a governance change applies to the next vote.
    function test_Delegate_FollowsALiveDefaultCurveChange() public {
        _toWindow();
        vault.setDefaultCurveId(2);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, CURVE_ID, 2));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_Delegate_DepositsExactlyTheCap() public {
        _toWindow();
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, CAP), delegate);
    }

    function testFuzz_RevertWhen_DelegateDepositsAboveTheCap(uint256 value) public {
        value = bound(value, CAP + 1, type(uint256).max);
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, value);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, value, CAP));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function testFuzz_Delegate_DepositsUpToTheCap(uint256 value) public {
        value = bound(value, 0, CAP);
        _toWindow();
        _hook(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, value), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    ////////////////////////////// Check 5: delegated, the schedule (ADR 0002) //////////////////////////////

    function test_RevertWhen_StartsOnTimestampIsNotDecimal() public {
        _toWindow();
        QuestVoteEnforcer.ScheduleWitness memory bad =
            QuestVoteEnforcer.ScheduleWitness({timestamp: bytes("2026-12-08"), admin: admin});
        bytes memory args = _argsFull(quest, _one(entryA), bad, _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, bytes("2026-12-08")));
        _hook(_terms(), args, exec, delegate);
    }

    function test_RevertWhen_DelegateGivesNoSchedule() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTimestamp.selector, bytes("")));
        _hook(_terms(), _argsWithoutSchedule(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_TimestampAtomDoesNotExist() public {
        _toWindow();
        uint256 other = START - 1;
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(other)));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(other, admin), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAtomMissing.selector, atom));
        _hook(_terms(), args, exec, delegate);
    }

    /// The timestamp atom exists but no `(quest, starts_on, atom)` triple was created.
    function test_RevertWhen_StartsOnTripleDoesNotExist() public {
        _toWindow();
        uint256 other = START - 1;
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(other)));
        vault.setTermCreated(atom, true);
        bytes memory args = _argsFull(quest, _one(entryA), _witness(other, admin), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, quest, startsOn, atom)
        );
        _hook(_terms(), args, exec, delegate);
    }

    /// The witness for ends_on is checked against the `ends_on` predicate, not `starts_on`: the
    /// start date's atom passed as the end is refused.
    function test_RevertWhen_EndsOnWitnessIsTheStartDate() public {
        _toWindow();
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(START)));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, admin), _witness(START, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, quest, endsOn, atom));
        _hook(_terms(), args, exec, delegate);
    }

    /// Another quest's schedule cannot be borrowed: the triple is recomputed from the args' quest.
    function test_RevertWhen_ScheduleBelongsToAnotherQuest() public {
        _toWindow();
        uint256 otherStart = START - 2 days;
        _date(otherQuest, startsOn, otherStart, admin);
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(otherStart)));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(otherStart, admin), _witness(END, admin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, quest, startsOn, atom)
        );
        _hook(_terms(), args, exec, delegate);
    }

    /// Defense in depth (SECURITY_REVIEW.md): a vault reporting the recomputed id as a counter-triple is refused.
    function test_RevertWhen_ScheduleTripleIsNotPositive() public {
        _toWindow();
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(START)));
        bytes32 triple = vault.calculateTripleId(quest, startsOn, atom);
        vault.setVaultType(triple, 2);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleNotPositive.selector, triple));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// A schedule held by an account that is not listed does not count, whoever created it.
    function test_RevertWhen_ScheduleHolderIsNotAListedAdmin() public {
        _toWindow();
        _schedule(quest, START, END, stranger);
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, stranger), _witness(END, stranger));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, stranger));
        _hook(_terms(), args, exec, delegate);
    }

    /// An unlisted account named for the end date only is refused before either date is read:
    /// both dates come from one admin (ADR 0121).
    function test_RevertWhen_EndsOnHolderIsNotAListedAdmin() public {
        _toWindow();
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, admin), _witness(END, stranger));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, admin, stranger));
        _hook(_terms(), args, exec, delegate);
    }

    /// A listed admin who holds no shares on the triple does not make it count.
    function test_RevertWhen_ListedAdminHoldsNoShares() public {
        _toWindow();
        vm.prank(enforcerOwner);
        enforcer.setAdmin(otherAdmin, true);
        bytes32 triple = vault.calculateTripleId(quest, startsOn, vault.calculateAtomId(bytes(vm.toString(START))));
        bytes memory args = _argsFull(quest, _one(entryA), _witness(START, otherAdmin), _witness(END, otherAdmin));
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, triple, otherAdmin));
        _hook(_terms(), args, exec, delegate);
    }

    /// The end date is checked as the start is: the admin who holds the start but not the end
    /// does not open the window.
    function test_RevertWhen_AdminHoldsTheStartButNotTheEnd() public {
        _toWindow();
        bytes32 triple = vault.calculateTripleId(quest, endsOn, vault.calculateAtomId(bytes(vm.toString(END))));
        vault.setShares(admin, triple, CURVE_ID, 0);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, triple, admin));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// Shares on a non-default curve do not count (SECURITY_REVIEW.md).
    function test_RevertWhen_AdminHoldsSharesOnAnotherCurveOnly() public {
        _toWindow();
        bytes32 triple = vault.calculateTripleId(quest, startsOn, vault.calculateAtomId(bytes(vm.toString(START))));
        vault.setShares(admin, triple, CURVE_ID, 0);
        vault.setShares(admin, triple, 2, 1 ether);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, triple, admin));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// The schedule counts on the default curve of the moment (spec ADR 0121): once governance
    /// moves the default, the admin's shares on the old one no longer open the window.
    function test_RevertWhen_TheDefaultCurveMovesAndTheScheduleStaysOnTheOldOne() public {
        _toWindow();
        vault.setDefaultCurveId(2);
        _holdTheQuestsLinksOn(2);
        bytes32 starts = vault.calculateTripleId(quest, startsOn, vault.calculateAtomId(bytes(vm.toString(START))));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, starts, admin));
        _hook(_terms(), _args(quest, entryA), _depositOn(tripleA, 2), delegate);
    }

    /// The admin holds the path of `quest` on `curveId` only.
    function _holdTheQuestsLinksOn(uint256 curveId) internal {
        bytes32 below = vault.calculateTripleId(quest, subdomainOf, collection);
        bytes32 top = vault.calculateTripleId(collection, isDomainOf, dao);
        vault.setShares(admin, below, CURVE_ID, 0);
        vault.setShares(admin, top, CURVE_ID, 0);
        vault.setShares(admin, below, curveId, 1);
        vault.setShares(admin, top, curveId, 1);
    }

    /// The tree's links count on the default curve of the moment, as the schedules do: once
    /// governance moves the default, the links on the old one stop every vote, own votes included,
    /// until the admins hold them on the new one (ADR 0154).
    function test_RevertWhen_TheDefaultCurveMovesAndTheLinksStayOnTheOldOne() public {
        _toWindow();
        vault.setDefaultCurveId(2);
        bytes32 below = vault.calculateTripleId(quest, subdomainOf, collection);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, below, admin));
        _hook(_terms(), _args(quest, entryA), _depositOn(tripleA, 2), delegate);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, below, admin));
        _hookLink(_managerTerms(dao, CAP), _argsWithoutSchedule(quest, entryA), _depositOn(tripleA, 2), va, dm);

        _holdTheQuestsLinksOn(2);
        _hookLink(_managerTerms(dao, CAP), _argsWithoutSchedule(quest, entryA), _depositOn(tripleA, 2), va, dm);
    }

    /// The same vote counts once the admin holds both dates on the new default only.
    function test_Delegate_VotesOnceTheScheduleIsHeldOnTheNewDefaultCurve() public {
        _toWindow();
        vault.setDefaultCurveId(2);
        _holdTheQuestsLinksOn(2);
        bytes32 starts = vault.calculateTripleId(quest, startsOn, vault.calculateAtomId(bytes(vm.toString(START))));
        bytes32 ends = vault.calculateTripleId(quest, endsOn, vault.calculateAtomId(bytes(vm.toString(END))));
        vault.setShares(admin, starts, CURVE_ID, 0);
        vault.setShares(admin, ends, CURVE_ID, 0);
        vault.setShares(admin, starts, 2, 1);
        vault.setShares(admin, ends, 2, 1);
        _hook(_terms(), _args(quest, entryA), _depositOn(tripleA, 2), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// Removing an admin withdraws the authority of the schedules it holds, live.
    function test_RevertWhen_ScheduleAdminWasRemoved() public {
        _toWindow();
        vm.prank(enforcerOwner);
        enforcer.setAdmin(admin, false);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, admin));
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    ////////////////////////////// Check 5: delegated, one admin's schedule (ADR 0121) //////////////////////////////

    /// Lists `who` if needed and has it hold `[start, end]` of `quest`.
    function _adminSchedules(address who, uint256 start, uint256 end) internal {
        if (!enforcer.isAdmin(who)) {
            vm.prank(enforcerOwner);
            enforcer.setAdmin(who, true);
        }
        _schedule(quest, start, end, who);
    }

    /// Args for a delegated vote on `quest` whose start is `startsOnAdmin`'s and whose end is
    /// `endsOnAdmin`'s.
    function _argsBy(uint256 start, address startsOnAdmin, uint256 end, address endsOnAdmin)
        internal
        view
        returns (bytes memory)
    {
        return _argsFull(quest, _one(entryA), _witness(start, startsOnAdmin), _witness(end, endsOnAdmin));
    }

    /// Two listed admins who each hold the whole schedule cannot lend each other a date.
    function test_RevertWhen_ScheduleWitnessesNameTwoAdmins() public {
        _toWindow();
        _adminSchedules(otherAdmin, START, END);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, admin, otherAdmin));
        _hook(_terms(), _argsBy(START, admin, END, otherAdmin), exec, delegate);
    }

    function test_RevertWhen_ScheduleWitnessesNameTwoAdminsTheOtherWayRound() public {
        _toWindow();
        _adminSchedules(otherAdmin, START, END);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, otherAdmin, admin));
        _hook(_terms(), _argsBy(START, otherAdmin, END, admin), exec, delegate);
    }

    /// Either admin's own pair opens the window, once per delegation and quest.
    function test_Delegate_VotesOnEitherAdminsOwnPair() public {
        _toWindow();
        _adminSchedules(otherAdmin, START, END);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        _hook(_terms(), _argsBy(START, admin, END, admin), exec, delegate);
        _hookAs(manager, OTHER_HASH, _terms(), _argsBy(START, otherAdmin, END, otherAdmin), exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
        assertTrue(enforcer.isUsed(manager, OTHER_HASH, quest));
    }

    /// The finding the rule closes (PR #83): one admin's start and another admin's later end would
    /// open a window that neither admin set. Here the time is outside both admins' windows and
    /// inside the mixed one.
    function test_RevertWhen_TwoAdminsDatesWouldOpenAWindowNeitherSet() public {
        uint256 laterStart = START + 10 days;
        uint256 laterEnd = START + 20 days;
        _adminSchedules(otherAdmin, laterStart, laterEnd);
        uint256 t = END + 1 days;
        assertTrue(t > END - CLOSES && t < laterStart + OPENS, "not outside both windows");
        assertTrue(t >= START + OPENS && t <= laterEnd - CLOSES, "not inside the mixed window");
        vm.warp(t);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, t));
        _hook(_terms(), _argsBy(START, admin, END, admin), exec, delegate);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, laterStart, laterEnd, t)
        );
        _hook(_terms(), _argsBy(laterStart, otherAdmin, laterEnd, otherAdmin), exec, delegate);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, admin, otherAdmin));
        _hook(_terms(), _argsBy(START, admin, laterEnd, otherAdmin), exec, delegate);
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    /// Two different accounts are refused before either date is read: listed or not, holding or
    /// not, whatever the witnessed text.
    function testFuzz_RevertWhen_ScheduleWitnessesNameTwoAccounts(
        address startsOnAdmin,
        address endsOnAdmin,
        bytes memory startText,
        bytes memory endText
    ) public {
        vm.assume(startsOnAdmin != endsOnAdmin);
        _toWindow();
        QuestVoteEnforcer.ScheduleWitness memory s =
            QuestVoteEnforcer.ScheduleWitness({timestamp: startText, admin: startsOnAdmin});
        QuestVoteEnforcer.ScheduleWitness memory e =
            QuestVoteEnforcer.ScheduleWitness({timestamp: endText, admin: endsOnAdmin});
        bytes memory args = _argsFull(quest, _one(entryA), s, e);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, startsOnAdmin, endsOnAdmin)
        );
        _hook(_terms(), args, exec, delegate);
    }

    /// For any two listed admins who each hold the whole schedule, a delegated vote passes exactly
    /// when both witnesses name the same one.
    function testFuzz_Delegate_OneAdminsPairPassesTwoAdminsRevert(address first, address second, bool same) public {
        vm.assume(first != address(0) && second != address(0));
        if (same) second = first;
        _toWindow();
        _adminSchedules(first, START, END);
        _adminSchedules(second, START, END);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        if (first != second) {
            vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, first, second));
        }
        _hook(_terms(), _argsBy(START, first, END, second), exec, delegate);
        assertEq(enforcer.isUsed(manager, HASH, quest), first == second);
    }

    /// The wallet reads its witnesses as a delegate does (ADR 0129): two admins' dates are refused.
    function test_RevertWhen_WalletNamesTwoAdmins() public {
        _toWindow();
        bytes memory args = _argsBy(START, admin, END, stranger);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, admin, stranger));
        _hook(_terms(), args, exec, wallet);
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    /// An own vote through the manager link reads no witness either (spec ADR 0033).
    function test_OwnVote_IgnoresWitnessesFromTwoAdmins() public {
        bytes memory args = _argsBy(START, admin, END, stranger);
        _hookLink(_managerTerms(collection, CAP), args, _deposit(wallet, tripleA, STAKE), va, dm);
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    ////////////////////////////// Check 5: delegated, the window //////////////////////////////

    function test_Delegate_VotesAtTheOpening() public {
        vm.warp(START + OPENS);
        _delegateVote();
    }

    function test_Delegate_VotesAtTheClosing() public {
        vm.warp(END - CLOSES);
        _delegateVote();
    }

    function test_RevertWhen_DelegateVotesOneSecondBeforeTheOpening() public {
        vm.warp(START + OPENS - 1);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START + OPENS - 1)
        );
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    function test_RevertWhen_DelegateVotesOneSecondAfterTheClosing() public {
        vm.warp(END - CLOSES + 1);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, END - CLOSES + 1)
        );
        _hook(_terms(), _args(quest, entryA), exec, delegate);
    }

    /// An end earlier than DELEGATE_CLOSES reverts with the window error, never an underflow panic.
    function test_RevertWhen_EndIsBeforeTheClosingOffset() public {
        bytes32 early = keccak256("early quest");
        _link(early, subdomainOf, collection, admin);
        bytes32 term = vault.calculateTripleId(entryA, bestOf, early);
        _schedule(early, 0, CLOSES - 1, admin);
        vm.warp(OPENS);
        bytes memory args = _argsFull(early, _one(entryA), _witness(0, admin), _witness(CLOSES - 1, admin));
        bytes memory exec = _deposit(wallet, term, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, early, 0, CLOSES - 1, OPENS)
        );
        _hook(_terms(), args, exec, delegate);
    }

    /// The window is exactly `[start + DELEGATE_OPENS, end - DELEGATE_CLOSES]`.
    function testFuzz_Delegate_WindowEdges(uint256 timestamp) public {
        timestamp = bound(timestamp, START - 1 days, END + 1 days);
        vm.warp(timestamp);
        bool inside = timestamp >= START + OPENS && timestamp <= END - CLOSES;
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        bytes memory args = _args(quest, entryA);
        if (!inside) {
            vm.expectRevert(
                abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, timestamp)
            );
        }
        _hook(_terms(), args, exec, delegate);
        assertEq(enforcer.isUsed(manager, HASH, quest), inside);
    }

    ////////////////////////////// Window properties //////////////////////////////

    /// Distinct delegation hash per probe, so a probe never meets an earlier probe's use flag.
    uint256 internal _windowCalls;

    /// Schedules a fresh quest of the collection with `[start, end]` held by the admin.
    function _freshQuest(uint256 start, uint256 end) internal returns (bytes32 q, bytes32 term) {
        q = keccak256(abi.encode("window quest", start, end));
        _link(q, subdomainOf, collection, admin);
        term = vault.calculateTripleId(entryA, bestOf, q);
        _schedule(q, start, end, admin);
    }

    /// Runs one delegated deposit at `t` under a fresh delegation hash. True when accepted; any
    /// refusal must be exactly the window error (never a panic or another check).
    function _accepts(bytes32 q, bytes32 term, uint256 start, uint256 end, uint256 t) internal returns (bool) {
        vm.warp(t);
        bytes memory args = _argsFull(q, _one(entryA), _witness(start, admin), _witness(end, admin));
        bytes memory exec = _deposit(wallet, term, STAKE);
        bytes32 hash = keccak256(abi.encode("window hash", ++_windowCalls));
        vm.prank(manager);
        try enforcer.beforeHook(_terms(), args, singleMode, exec, hash, address(0), delegate) {
            return true;
        } catch (bytes memory reason) {
            assertEq(
                reason, abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, q, start, end, t)
            );
            return false;
        }
    }

    /// For any schedule (empty windows and ends earlier than DELEGATE_CLOSES included) and any
    /// time, a delegate is accepted exactly when `start + DELEGATE_OPENS <= t <= end - DELEGATE_CLOSES`
    /// (ADR 0005), written here with the subtraction moved, on purpose, to the other side.
    function testFuzz_Window_AcceptsExactlyTheSpecInterval(uint256 start, uint256 duration, uint256 t) public {
        start = bound(start, 0, 99_999_999_999);
        uint256 end = start + bound(duration, 0, 60 days);
        t = bound(t, start > 5 days ? start - 5 days : 0, end + 5 days);
        (bytes32 q, bytes32 term) = _freshQuest(start, end);
        bool inside = t >= start + OPENS && (end >= CLOSES && t <= end - CLOSES);
        assertEq(_accepts(q, term, start, end, t), inside);
    }

    /// No off-by-one at either edge: for any schedule with a non-empty window, the opening and the
    /// closing second are accepted and the seconds just outside are refused.
    function testFuzz_Window_BothEdgesAreInclusive(uint256 start, uint256 duration) public {
        start = bound(start, 1, 99_999_999_999);
        uint256 end = start + OPENS + CLOSES + bound(duration, 0, 60 days);
        (bytes32 q, bytes32 term) = _freshQuest(start, end);
        assertFalse(_accepts(q, term, start, end, start + OPENS - 1), "accepted before the opening");
        assertTrue(_accepts(q, term, start, end, start + OPENS), "refused the opening second");
        assertTrue(_accepts(q, term, start, end, end - CLOSES), "refused the closing second");
        assertFalse(_accepts(q, term, start, end, end - CLOSES + 1), "accepted after the closing");
    }

    /// The accepted times form one interval: between two accepted times, every time is accepted
    /// (the edges are monotonic: no hole, no second window).
    function testFuzz_Window_IsAnInterval(uint256 a, uint256 b, uint256 c) public {
        (bytes32 q, bytes32 term) = _freshQuest(START, END);
        uint256 lo = bound(a, START - 1 days, END + 1 days);
        uint256 hi = bound(b, lo, END + 1 days);
        uint256 mid = bound(c, lo, hi);
        bool loIn = _accepts(q, term, START, END, lo);
        bool hiIn = _accepts(q, term, START, END, hi);
        bool midIn = _accepts(q, term, START, END, mid);
        if (loIn && hiIn) assertTrue(midIn, "hole inside the window");
    }

    /// Translation: moving the whole schedule later by `shift` moves the accepted times by
    /// exactly `shift` (each edge follows its own date, monotonically).
    function testFuzz_Window_MovesWithTheSchedule(uint256 shift, uint256 t) public {
        shift = bound(shift, 1, 10 days);
        t = bound(t, START - 1 days, END + 1 days);
        (bytes32 q1, bytes32 term1) = _freshQuest(START, END);
        (bytes32 q2, bytes32 term2) = _freshQuest(START + shift, END + shift);
        assertEq(_accepts(q2, term2, START + shift, END + shift, t + shift), _accepts(q1, term1, START, END, t));
    }

    ////////////////////////////// Check 5: once per quest (ADR 0004) //////////////////////////////

    function test_RevertWhen_DelegationIsUsedTwiceOnAQuest() public {
        _toWindow();
        _delegateVote();
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(_terms(), _args(quest, entryB), exec, delegate);
    }

    /// Whoever redeems through the same link (a sub-delegate through a relay) meets the same flag.
    function test_RevertWhen_AnotherRedeemerUsesTheSameDelegationOnTheQuest() public {
        _toWindow();
        _delegateVote();
        bytes memory exec = _deposit(wallet, tripleB, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(_terms(), _args(quest, entryB), exec, makeAddr("subDelegate"));
    }

    function test_Delegate_UsesTheSameDelegationOnAnotherQuest() public {
        _toWindow();
        _delegateVote();
        bytes32 term = vault.calculateTripleId(entryA, bestOf, otherQuest);
        _hook(_terms(), _args(otherQuest, entryA), _deposit(wallet, term, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, otherQuest));
    }

    function test_Delegate_AnotherDelegationOfTheSameWalletIsIndependent() public {
        _toWindow();
        _delegateVote();
        _hookAs(manager, OTHER_HASH, _terms(), _args(quest, entryB), _deposit(wallet, tripleB, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, OTHER_HASH, quest));
    }

    ////////////////////////////// The caller (ADR 0122) //////////////////////////////

    /// A vote the DelegationManager would pass is refused from any other caller, and writes no
    /// flag anywhere.
    function testFuzz_RevertWhen_AnyoneButTheDelegationManagerRunsTheHook(address caller) public {
        vm.assume(caller != manager);
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, caller));
        _hookAs(caller, HASH, _terms(), _args(quest, entryA), exec, delegate);
        assertFalse(enforcer.isUsed(caller, HASH, quest));
        assertFalse(enforcer.isUsed(manager, HASH, quest));
        _delegateVote();
        assertTrue(enforcer.isUsed(manager, HASH, quest));
    }

    /// The caller is checked before anything the hook carries is read.
    function testFuzz_RevertWhen_AnotherCallerSendsAnything(
        bytes calldata terms,
        bytes calldata args,
        bytes32 mode,
        bytes calldata exec,
        address redeemer
    ) public {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, stranger));
        vm.prank(stranger);
        enforcer.beforeHook(terms, args, ModeCode.wrap(mode), exec, HASH, address(0), redeemer);
    }

    /// Another DelegationManager, a contract the framework could have deployed, is refused too,
    /// and no flag is written in its name.
    function test_RevertWhen_AnotherDelegationManagerRunsTheHook() public {
        vm.etch(otherManager, hex"00");
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, otherManager));
        _hookAs(otherManager, HASH, _terms(), _args(quest, entryA), exec, delegate);
        assertFalse(enforcer.isUsed(otherManager, HASH, quest));
    }

    /// The wallet is no caller either: a wallet running the hook itself, on a vote the
    /// DelegationManager would let through, is refused.
    function test_RevertWhen_TheWalletRunsTheHookItself() public {
        _toWindow();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, wallet));
        _hookAs(wallet, HASH, _terms(), _args(quest, entryA), exec, wallet);
        assertFalse(enforcer.isUsed(wallet, HASH, quest));
    }

    /// The pause comes first: while paused, any caller gets `EnforcedPause` (ADR 0117).
    function test_RevertWhen_PausedBeforeTheCallerIsChecked() public {
        _toWindow();
        _pause();
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _hookAs(stranger, HASH, _terms(), _args(quest, entryA), exec, delegate);
    }

    ////////////////////////////// Domain on the delegated path //////////////////////////////

    function test_Delegate_DomainEqualToTheQuestPasses() public {
        _toWindow();
        _hook(_termsWith(quest, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
    }

    /// A DAO delegation (ADR 0112) votes once on each quest of the collection.
    function test_Delegate_DaoDomainVotesOnceOnEachQuest() public {
        _toWindow();
        bytes memory terms = _termsWith(dao, CAP);
        bytes32 otherTerm = vault.calculateTripleId(entryA, bestOf, otherQuest);
        _hook(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), delegate);
        _hook(terms, _args(otherQuest, entryA), _deposit(wallet, otherTerm, STAKE), delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
        assertTrue(enforcer.isUsed(manager, HASH, otherQuest));
        bytes memory again = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hook(terms, _args(quest, entryA), again, delegate);
    }

    /// A DAO delegation keeps every delegated rule: here the window.
    function test_RevertWhen_DaoDelegateVotesOutsideTheWindow() public {
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, block.timestamp)
        );
        _hook(_termsWith(dao, CAP), _args(quest, entryA), exec, delegate);
    }

    /// `otherQuest` hangs from nothing under `quest`: its path to the DAO does not cross `quest`, and
    /// no path through `quest` reaches it.
    function test_RevertWhen_DelegateVotesOutsideTheDomain() public {
        _toWindow();
        bytes32 term = vault.calculateTripleId(entryA, bestOf, otherQuest);
        bytes memory exec = _deposit(wallet, term, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _hook(_termsWith(quest, CAP), _args(otherQuest, entryA), exec, delegate);

        bytes memory throughQuest = _argsPath(
            otherQuest, _one(entryA), _witness(START, admin), _witness(END, admin), _three(quest, collection, dao)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, otherQuest, subdomainOf, quest));
        _hook(_termsWith(quest, CAP), throughQuest, exec, delegate);
    }

    /// The domain escape (ADR 0031): anyone can create `(otherQuest, is subdomain of, quest)`; a
    /// delegation scoped to `quest` counts it only once an admin holds it (ADR 0150).
    function test_RevertWhen_DelegateLinksAnotherQuestUnderTheDomain() public {
        _toWindow();
        bytes32 link = vault.calculateTripleId(otherQuest, subdomainOf, quest);
        vault.setTermCreated(link, true);
        vault.setVaultType(link, 1);
        vault.setShares(stranger, link, CURVE_ID, 1);
        bytes32 term = vault.calculateTripleId(entryA, bestOf, otherQuest);
        bytes memory exec = _deposit(wallet, term, STAKE);
        bytes memory args = _argsPath(
            otherQuest, _one(entryA), _witness(START, admin), _witness(END, admin), _three(quest, collection, dao)
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, link, admin));
        _hook(_termsWith(quest, CAP), args, exec, delegate);

        vault.setShares(admin, link, CURVE_ID, 1);
        _hook(_termsWith(quest, CAP), args, exec, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, otherQuest));
    }


    ////////////////////////////// The voting account (spec ADR 0033) //////////////////////////////

    /// The address the Smart Accounts Kit derives (`getCounterfactualAccountData`, Hybrid, salt
    /// `0x`, the canonical SimpleFactory and HybridDeleGatorImpl), computed by the SDK on 2026-12-08.
    function test_VotingAccountOf_MatchesTheSmartAccountsKit() public view {
        assertEq(
            enforcer.votingAccountOf(0x1111111111111111111111111111111111111111),
            0x13eFc9C5c3B853C894802Cf71B658ec586D2d909
        );
        assertEq(
            enforcer.votingAccountOf(0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74),
            0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96
        );
    }

    /// The init code is what the SimpleFactory deploys at `votingAccountOf` with salt `0x`.
    function testFuzz_VotingAccountInitCode_DeploysAtVotingAccountOf(address owner) public view {
        bytes32 initCodeHash = keccak256(enforcer.votingAccountInitCode(owner));
        assertEq(
            vm.computeCreate2Address(bytes32(0), initCodeHash, 0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c),
            enforcer.votingAccountOf(owner)
        );
    }

    ////////////////////////////// The manager link (spec ADR 0033) //////////////////////////////

    function test_RevertWhen_ManagerLinkIsNotFromTheVotingAccount() public {
        _toWindow();
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, dm, va));
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, delegate);
    }

    /// A browser key cannot sign a manager link for itself: only the wallet's voting account can.
    function testFuzz_RevertWhen_ManagerLinkDelegatorIsAnyoneElse(address delegator) public {
        vm.assume(delegator != va);
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, delegator, va)
        );
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), exec, delegator, dm);
    }

    /// Own vote: the redeemer is the delegation manager the link names. No window, no cap, no flag.
    function test_OwnVote_PassesBeforeTheWindowAboveTheCapWithNoFlagNorEvent() public {
        vm.warp(START - 10 days);
        vm.recordLogs();
        _hookLink(_managerTerms(collection, CAP), _argsWithoutSchedule(quest, entryA), _deposit(wallet, tripleA, CAP * 5), va, dm);
        assertEq(vm.getRecordedLogs().length, 0, "own vote emitted");
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    function test_OwnVote_RepeatsOnTheSameQuest() public {
        bytes memory terms = _managerTerms(collection, CAP);
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
        _hookLink(terms, _argsWithoutSchedule(quest, entryB), _deposit(wallet, tripleB, STAKE), va, dm);
    }

    function test_OwnVote_DepositsAgainst() public {
        _hookLink(_managerTerms(collection, CAP), _argsWithoutSchedule(quest, entryA), _deposit(wallet, counterA, STAKE), va, dm);
    }

    /// An own vote is on the vault's default curve, as every vote through the enforcer is (ADR 0128).
    function test_RevertWhen_OwnVoteIsOnAnotherCurve() public {
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _depositOn(tripleA, 2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 2, CURVE_ID));
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), exec, va, dm);
    }

    function testFuzz_RevertWhen_OwnVoteIsOnAnyOtherCurve(uint256 curveId) public {
        vm.assume(curveId != CURVE_ID);
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _depositOn(tripleA, curveId);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, curveId, CURVE_ID));
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), exec, va, dm);
    }

    function test_OwnVote_DepositsInBatchOnTheDefaultCurve() public {
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = CURVE_ID;
        curveIds[1] = CURVE_ID;
        _hookLink(_managerTerms(collection, CAP), _argsN(2), _batchCurves(curveIds), va, dm);
    }

    function test_RevertWhen_OwnVoteBatchHasANonDefaultCurve() public {
        uint256[] memory curveIds = new uint256[](2);
        curveIds[0] = CURVE_ID;
        curveIds[1] = 2;
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _batchCurves(curveIds);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 2, CURVE_ID));
        _hookLink(terms, _argsN(2), exec, va, dm);
    }

    function test_RevertWhen_OwnVoteBatchHasFewerCurvesThanTerms() public {
        uint256[] memory curveIds = new uint256[](1);
        curveIds[0] = CURVE_ID;
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _batchCurves(curveIds);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveCountMismatch.selector, 1, 2));
        _hookLink(terms, _argsN(2), exec, va, dm);
    }

    /// The default curve is read live for an own vote too: after a governance change, the old
    /// default is refused and the new one passes.
    function test_OwnVote_FollowsALiveDefaultCurveChange() public {
        vault.setDefaultCurveId(2);
        _holdTheQuestsLinksOn(2);
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory args = _argsWithoutSchedule(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, CURVE_ID, 2));
        _hookLink(terms, args, exec, va, dm);
        _hookLink(terms, args, _depositOn(tripleA, 2), va, dm);
    }

    function test_RevertWhen_OwnVoteRedeems() public {
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, dm, wallet));
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), _redeem(wallet, tripleA), va, dm);
    }

    function test_RevertWhen_OwnVoteCreditsAnotherReceiver() public {
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(stranger, tripleA, STAKE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, stranger, wallet));
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), exec, va, dm);
    }

    /// The owner's manager link may name the DAO level (ADR 0112).
    function test_OwnVote_DaoDomainPasses() public {
        _hookLink(_managerTerms(dao, CAP), _argsWithoutSchedule(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    /// The own vote needs its path too: the manager link's domain bounds every voice.
    function test_RevertWhen_OwnVoteIsOutsideTheDomain() public {
        bytes memory terms = _managerTerms(otherQuest, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, otherQuest));
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    /// A manager link on the DAO reaches a domain the Safe adds later, for the owner's own votes too
    /// (ADRs 0150, 0152).
    function test_OwnVote_ReachesADomainAddedAfterTheDeployment() public {
        bytes32 term = _addBudget();
        QuestVoteEnforcer.ScheduleWitness memory none;
        bytes memory args = _argsPath(round, _one(entryA), none, none, _budgetPath());
        _hookLink(_managerTerms(dao, CAP), args, _deposit(wallet, term, STAKE), va, dm);
    }

    function test_RevertWhen_OwnVoteIsOnATermOutsideTheQuest() public {
        bytes32 term = keccak256("not an entry");
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnEntry.selector, term, entryA, quest));
        _hookLink(terms, _argsWithoutSchedule(quest, entryA), _deposit(wallet, term, STAKE), va, dm);
    }

    /// A delegate's vote through the manager link: every check but the use flag (spec ADR 0033).
    /// Each passes after an enforced delegation the owner's delegation account signed ran first in
    /// its redemption, as the DelegationManager runs the hooks leaf to root (ADR 0167).
    function test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        _hookChild(keccak256("child 1"), dm);
        vm.recordLogs();
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
        assertEq(vm.getRecordedLogs().length, 0, "manager link emitted");
        _hookChildFor(keccak256("child 2"), dm, stranger);
        vm.recordLogs();
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, stranger);
        assertEq(vm.getRecordedLogs().length, 0, "manager link emitted");
        assertFalse(enforcer.isUsed(manager, HASH, quest));
    }

    /// Finding I-1 (ADR 0167): no link below the manager link ran the enforcer, so no delegation
    /// would be marked used.
    function test_RevertWhen_ManagerLinkDelegatedVoteHasNoEnforcedLinkBelow() public {
        _toWindow();
        _expectUnenforced();
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
    }

    /// Finding I-1: the record of one enforced link serves one manager link.
    function test_RevertWhen_TheRecordOfAnEnforcedLinkIsUsedTwice() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        _hookChild(HASH, dm);
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
        _expectUnenforced();
        _hookLink(terms, _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
    }

    /// Finding I-1: an enforced link another account signed does not count, a delegate's relay
    /// included.
    function test_RevertWhen_TheEnforcedLinkIsNotTheDelegationAccountsOwn() public {
        _toWindow();
        _hookChild(HASH, stranger);
        _expectUnenforced();
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
    }

    /// Finding I-1: `afterHook` clears a record no manager link consumed, so it cannot serve a
    /// later redemption.
    function test_RevertWhen_TheRecordWasClearedByAfterHook() public {
        _toWindow();
        _hookChild(HASH, dm);
        vm.prank(manager);
        enforcer.afterHook(_terms(), "", singleMode, "", HASH, dm, delegate);
        _expectUnenforced();
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
    }

    /// Finding H-1 (ADR 0169): the record holds the vote its link checked, so a manager link that
    /// casts another vote in the same redemption, as a chain redeemed from inside another would,
    /// finds none.
    function testFuzz_RevertWhen_TheRecordIsForAnotherVote(uint256 stake) public {
        stake = bound(stake, 1, CAP);
        vm.assume(stake != STAKE);
        _toWindow();
        _hookChild(HASH, dm);
        _expectUnenforced();
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, stake), va, delegate);
    }

    /// Finding H-1 (ADR 0169): the record holds the redeemer of the redemption that wrote it, so a
    /// manager link another account redeems, as the contract that starts a nested redemption
    /// does, finds none.
    function testFuzz_RevertWhen_TheRecordIsForAnotherRedeemer(address redeemer) public {
        vm.assume(redeemer != delegate && redeemer != dm);
        _toWindow();
        _hookChild(HASH, dm);
        _expectUnenforced();
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, redeemer);
    }

    /// Finding J-3 (ADR 0169): the record holds the vote's call data, so a manager link that casts
    /// the same stake for the same redeemer on another entry of the quest finds none.
    function test_RevertWhen_TheRecordIsForTheSameStakeOnAnotherEntry() public {
        _toWindow();
        _hookChild(HASH, dm);
        _expectUnenforced();
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryB), _deposit(wallet, tripleB, STAKE), va, delegate);
    }

    /// Finding J-3 (ADR 0169): the record holds every word of the execution, its last one included,
    /// so the same vote with another minimum of shares finds none.
    function testFuzz_RevertWhen_TheRecordIsForAnotherMinimumOfShares(uint256 minShares) public {
        vm.assume(minShares != 0);
        _toWindow();
        _hookChild(HASH, dm);
        bytes memory exec = _exec(STAKE, abi.encodeCall(IMultiVault.deposit, (wallet, tripleA, CURVE_ID, minShares)));
        _expectUnenforced();
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), exec, va, delegate);
    }

    /// The record is `keccak256(abi.encodePacked(redeemer, execution))`. `_checkedVote` reads both
    /// from `beforeHook`'s calldata at fixed positions, the execution's offset in the fourth head
    /// word and the redeemer in the seventh: a change of `beforeHook`'s parameters that moves either
    /// fails here (ADR 0169).
    function testFuzz_TheRecordIsTheHashOfTheRedeemerAndTheExecution(address redeemer, uint256 stake, uint256 minShares)
        public
    {
        stake = bound(stake, 1, CAP);
        _toWindow();
        bytes memory terms = _terms();
        bytes memory args = _args(quest, entryA);
        bytes memory exec = _exec(stake, abi.encodeCall(IMultiVault.deposit, (wallet, tripleA, CURVE_ID, minShares)));
        vm.record();
        vm.prank(manager);
        enforcer.beforeHook(terms, args, singleMode, exec, HASH, dm, redeemer);
        (, bytes32[] memory written) = vm.accesses(address(enforcer));
        bytes32 expected = keccak256(abi.encodePacked(redeemer, exec));
        bool recorded;
        for (uint256 i; i < written.length; ++i) {
            if (vm.load(address(enforcer), written[i]) == expected) recorded = true;
        }
        assertTrue(recorded, "no slot holds the hash of the redeemer and the execution");
    }

    /// `afterHook` writes under its caller only: any other account clears nothing the
    /// DelegationManager recorded, and emits nothing (ADR 0167).
    function testFuzz_AfterHook_ByAnotherCallerClearsNoRecord(address caller, address delegator) public {
        vm.assume(caller != manager);
        _toWindow();
        _hookChild(HASH, dm);
        vm.recordLogs();
        vm.prank(caller);
        enforcer.afterHook(_terms(), "", singleMode, "", HASH, delegator, delegate);
        assertEq(vm.getRecordedLogs().length, 0, "afterHook emitted");
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
    }

    /// The DelegationManager's `afterHook` clears the record of its own delegator only.
    function testFuzz_AfterHook_ClearsOnlyTheRecordOfItsDelegator(address delegator) public {
        vm.assume(delegator != dm);
        _toWindow();
        _hookChild(HASH, dm);
        vm.prank(manager);
        enforcer.afterHook(_terms(), "", singleMode, "", HASH, delegator, delegate);
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, delegate);
    }

    /// An own vote needs no enforced link below: the manager link redeemed by the delegation account
    /// it names checks no record (ADRs 0033, 0167).
    function test_OwnVote_NeedsNoEnforcedLinkBelow() public {
        _hookLink(_managerTerms(collection, CAP), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), va, dm);
    }

    /// A delegation the owner's delegation account signed, run as the DelegationManager runs the
    /// link below a manager link, for `delegate`.
    function _hookChild(bytes32 delegationHash, address delegator) internal {
        _hookChildFor(delegationHash, delegator, delegate);
    }

    /// `_hookChild` in a redemption `redeemer` started: every hook of one chain receives the same
    /// redeemer and execution.
    function _hookChildFor(bytes32 delegationHash, address delegator, address redeemer) internal {
        bytes memory args = _args(quest, entryA);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.prank(manager);
        enforcer.beforeHook(_terms(), args, singleMode, exec, delegationHash, delegator, redeemer);
    }

    function _expectUnenforced() internal {
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationWithoutEnforcer.selector, dm));
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteExceedsTheCap() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(wallet, tripleA, CAP + 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _hookLink(terms, _args(quest, entryA), exec, va, delegate);
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteIsBeforeTheWindow() public {
        vm.warp(START + OPENS - 1);
        bytes memory terms = _managerTerms(collection, CAP);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START + OPENS - 1
            )
        );
        _hookLink(terms, _args(quest, entryA), exec, va, delegate);
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteRedeems() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, delegate, wallet));
        _hookLink(terms, _args(quest, entryA), _redeem(wallet, tripleA), va, delegate);
    }

    function test_RevertWhen_ManagerLinkDelegatedVoteIsOnAnotherCurve() public {
        _toWindow();
        bytes memory terms = _managerTerms(collection, CAP);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, 7, CURVE_ID));
        _hookLink(terms, _args(quest, entryA), _depositOn(tripleA, 7), va, delegate);
    }

    /// A standard link keeps its flag whoever its delegator is: the delegation manager signs them.
    function test_Delegation_FromTheManagerKeepsItsFlag() public {
        _toWindow();
        _hookLink(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, delegate);
        assertTrue(enforcer.isUsed(manager, HASH, quest));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, HASH, quest));
        _hookLink(_terms(), _args(quest, entryA), _deposit(wallet, tripleA, STAKE), dm, delegate);
    }

    /// The delegation manager redeeming a standard link is delegated, not an own vote: the window applies.
    function test_RevertWhen_ManagerRedeemsAStandardLinkBeforeTheWindow() public {
        vm.warp(START);
        bytes memory exec = _deposit(wallet, tripleA, STAKE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, START, END, START)
        );
        _hookLink(_terms(), _args(quest, entryA), exec, dm, dm);
    }
}
