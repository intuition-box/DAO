// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {stdError} from "forge-std/StdError.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Delegation, Caveat} from "@delegation-framework/utils/Types.sol";

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";
import {DelegationFork} from "./DelegationFork.sol";

/// @notice The vault's general settings, for its minimum deposit.
interface IMultiVaultConfig {
    /// @notice The admin, the protocol multisig, the fee denominator, the trust bonding, the
    ///         minimum deposit, the minimum share, the atom data's longest length and the fee
    ///         threshold.
    function getGeneralConfig()
        external
        view
        returns (address, address, uint256, address, uint256 minDeposit, uint256, uint256, uint256);
}

/// @notice The upgrade of the live enforcer to the domain tree, rehearsed on a fork of 1155 on the
///         deployed proxy, Timelock and Safe (spec/plan/graph-domains.md, "Testnet and mainnet";
///         ADRs 0150 to 0154): the Safe backs the tree's three links (batch 1), then schedules and
///         executes on the Timelock the upgrade whose call sets the tree's top predicate (batch 2).
///         Votes before it with the v2 args, then after it with the path to the DAO, on the two
///         quests and in a domain added on the fork. Runs only when `INTUITION_MAINNET_RPC` is
///         set, against a local anvil fork; skipped otherwise.
contract UpgradeToDomainTreeForkTest is DelegationFork {
    // packages/core/deployments/1155.json; setUp checks each against the chain.
    IMultiVault internal constant MAINNET_VAULT = IMultiVault(0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e);
    QuestVoteEnforcer internal constant PROXY = QuestVoteEnforcer(0x22AD5425b1e64e48D57f869C84b09853c31EdDC6);
    address internal constant V2_IMPLEMENTATION = 0x07710ab2f3c2Bf0552332c688732482EDf1e6b98;
    TimelockController internal constant TIMELOCK =
        TimelockController(payable(0x834307EAC7E3012e0B8f47200F0c518F69e1B696));
    address internal constant SAFE = 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658;
    /// `is domain of` on 1155 and the three links of the tree the graph batch created, which the
    /// Safe does not hold yet (spec/plan/graph-domains.md; read on 1155, 2026-12-23).
    bytes32 internal constant IS_DOMAIN_OF = 0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83;
    bytes32 internal constant QUESTS_LINK = 0x5cb0b983121d9e5cdbbfd29f3007dd1e28458c18073c9a3f6a10b4fec4e4b5b0;
    bytes32 internal constant QUEST_1_LINK = 0xbf29f4545475a9a987eab526bb685e120a2afbd677aa80a7a66cc930259fdfb5;
    bytes32 internal constant QUEST_2_LINK = 0xded194a10c93d1966a680744bb11bdd455b0fc05c66a524b014862f09c7aa263;
    /// The two quests the Safe schedules (spec ADR 0139).
    bytes32 internal constant QUEST_1 = 0xa9330e885dd2c61fb2e72afa090b8a80949976d9623181813bb532994cf9dc6b;
    bytes32 internal constant QUEST_2 = 0x0ddf18a291822c9238c656cb60555ca5890c12b07d62b3c568546fdf4c5dc0a1;
    /// OpenZeppelin's `Initializable` slot, ERC-7201 `openzeppelin.storage.Initializable`.
    bytes32 internal constant INITIALIZABLE = 0xf0c57e16840df040f15088dc2f81fe391c3923bec73e23a9662efc9c229c6a00;

    /// The v2 args (commit 80641d26), which the app sends until the enforcer answers
    /// `IS_DOMAIN_OF_ID()` (spec/plan/graph-domains.md, "App and scripts").
    struct V2Args {
        bytes32 questId;
        bytes32[] entryIds;
        QuestVoteEnforcer.ScheduleWitness startsOn;
        QuestVoteEnforcer.ScheduleWitness endsOn;
    }

    /// Whoever creates the fork's entries and domains: who creates a term does not matter.
    address internal fixtures = makeAddr("fixtureCreator");
    bytes32 internal subdomainOf;
    User internal owner;
    User internal delegate;
    /// `(entry1, best of, quest)` for each of the two quests: the terms a vote deposits on.
    bytes32 internal entryOnQuest1;
    bytes32 internal entryOnQuest2;
    /// The new implementation, deployed on the fork.
    address internal implementation;

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 forkBlock = vm.envOr("INTUITION_MAINNET_FORK_BLOCK", uint256(0));
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);
        assertEq(block.chainid, 1155, "not Intuition mainnet");
        _checkTheFramework();

        vault = MAINNET_VAULT;
        enforcer = PROXY;
        assertEq(_implementation(), V2_IMPLEMENTATION, "the proxy runs another implementation");
        assertEq(uint256(vm.load(address(PROXY), INITIALIZABLE)), 1, "the proxy is not at version 1");
        assertEq(PROXY.timelock(), address(TIMELOCK));
        assertEq(PROXY.owner(), SAFE);
        assertTrue(PROXY.isAdmin(SAFE), "the Safe is not an admin");
        collection = PROXY.COLLECTION_ID();
        dao = PROXY.DAO_ID();
        subdomainOf = PROXY.SUBDOMAIN_OF_ID();
        assertTrue(vault.isTermCreated(IS_DOMAIN_OF), "no is domain of atom");
        assertEq(vault.calculateTripleId(collection, IS_DOMAIN_OF, dao), QUESTS_LINK);
        assertEq(vault.calculateTripleId(QUEST_1, subdomainOf, collection), QUEST_1_LINK);
        assertEq(vault.calculateTripleId(QUEST_2, subdomainOf, collection), QUEST_2_LINK);
        (, curveId) = vault.getBondingCurveConfig();

        // The Safe is the only admin: it schedules both quests, for a session open for delegates
        // now, started 3 days ago and ending in 2 (ADR 0002).
        admin = SAFE;
        vm.deal(SAFE, SAFE.balance + 10 ether);
        vm.deal(fixtures, 1 ether);
        entry1 = _atom(fixtures, "upgrade-fork-fixture: entry");
        entryOnQuest1 = _triple(fixtures, entry1, BEST_OF, QUEST_1);
        entryOnQuest2 = _triple(fixtures, entry1, BEST_OF, QUEST_2);
        start = block.timestamp - 3 days;
        end = block.timestamp + 2 days;
        _scheduleBy(SAFE, QUEST_1, start, end);
        _scheduleBy(SAFE, QUEST_2, start, end);
        _onboard(owner, "upgradeOwner");
        _onboard(delegate, "upgradeDelegate");
        implementation = address(new QuestVoteEnforcer());
    }

    ////////////////////////////// The Safe's two batches //////////////////////////////

    /// Batch 1: the Safe deposits the vault's minimum on each of the tree's three links.
    function _backTheLinks() internal {
        (,,,, uint256 minDeposit,,,) = IMultiVaultConfig(address(vault)).getGeneralConfig();
        bytes32[3] memory links = [QUESTS_LINK, QUEST_1_LINK, QUEST_2_LINK];
        for (uint256 i; i < links.length; ++i) {
            vm.prank(SAFE);
            vault.deposit{value: minDeposit}(SAFE, links[i], curveId, 0);
            assertGt(vault.getShares(SAFE, links[i], curveId), 0, "the Safe holds no shares on a link");
        }
    }

    /// The upgrade's call: the new implementation, then the tree's top predicate in the same call,
    /// so nobody can set it first (spec ADR 0150).
    function _upgradeCall() internal view returns (bytes memory) {
        return abi.encodeCall(
            UUPSUpgradeable.upgradeToAndCall,
            (implementation, abi.encodeCall(QuestVoteEnforcer.initializeDomainTree, (IS_DOMAIN_OF)))
        );
    }

    /// Batch 2, first call: the Safe schedules the upgrade on the Timelock, at delay 0 (spec ADR
    /// 0132).
    function _scheduleTheUpgrade() internal {
        assertEq(TIMELOCK.getMinDelay(), 0, "the Safe raised the delay: the upgrade waits it out");
        vm.prank(SAFE);
        TIMELOCK.schedule(address(PROXY), 0, _upgradeCall(), bytes32(0), bytes32(0), 0);
    }

    /// Batch 2, second call: the Safe executes it.
    function _executeTheUpgrade() internal {
        vm.prank(SAFE);
        TIMELOCK.execute(address(PROXY), 0, _upgradeCall(), bytes32(0), bytes32(0));
    }

    function _upgrade() internal {
        _scheduleTheUpgrade();
        _executeTheUpgrade();
    }

    function _implementation() internal view returns (address) {
        return address(uint160(uint256(vm.load(address(PROXY), ERC1967Utils.IMPLEMENTATION_SLOT))));
    }

    ////////////////////////////// Delegations and args //////////////////////////////

    /// The manager link names the DAO on 1155, as the app signs it there (spec ADR 0152).
    function _managerQve(address wallet, address dm) internal view override returns (Caveat memory) {
        return Caveat({enforcer: address(enforcer), terms: abi.encode(wallet, dao, MANAGER_CAP, dm), args: ""});
    }

    /// A delegation signed after the upgrade, with every field of the terms: `maxDepth` levels
    /// below `domain`, on the live tree (spec ADRs 0151, 0153).
    function _delegateWithDepth(User storage from, address delegateDm, bytes32 domain, uint256 maxDepth, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        bytes memory terms = abi.encode(
            QuestVoteEnforcer.Terms({
                wallet: from.wallet,
                domainId: domain,
                capPerSession: CAP,
                manager: address(0),
                delegateLink: bytes32(0),
                maxDepth: maxDepth,
                snapshotRoot: bytes32(0)
            })
        );
        return _sign(
            from.keyPk,
            _delegation(
                from.dm,
                delegateDm,
                _hash(_link(from)),
                _only(Caveat({enforcer: address(enforcer), terms: terms, args: ""})),
                salt
            )
        );
    }

    /// The v2 args of a vote on entry 1 of `questId`, scheduled by the Safe.
    function _v2Args(bytes32 questId) internal view returns (bytes memory) {
        bytes32[] memory entries = new bytes32[](1);
        entries[0] = entry1;
        return abi.encode(
            V2Args({
                questId: questId,
                entryIds: entries,
                startsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(start)), admin: SAFE}),
                endsOn: QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(end)), admin: SAFE})
            })
        );
    }

    /// The args of a vote on entry 1 of `sessionId` on `path`, every hop the Safe's.
    function _argsOnPath(bytes32 sessionId, bytes32[] memory path) internal view returns (bytes memory) {
        QuestVoteEnforcer.Args memory a = abi.decode(_args(sessionId), (QuestVoteEnforcer.Args));
        a.path = path;
        a.hopAdmins = new address[](path.length);
        for (uint256 i; i < path.length; ++i) {
            a.hopAdmins[i] = SAFE;
        }
        return abi.encode(a);
    }

    function _two(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory list) {
        list = new bytes32[](2);
        list[0] = a;
        list[1] = b;
    }

    ////////////////////////////// The upgrade //////////////////////////////

    /// The upgrade lands at the same address, sets the tree's top predicate once, moves the
    /// initialized version to 2 and keeps every setting, role and admin (spec ADRs 0110, 0150).
    function test_Upgrade_SetsTheTreeAndKeepsEverySetting() public {
        QuestVoteEnforcer.Config memory before = _config();
        address pauser = PROXY.pauser();
        vm.expectRevert();
        PROXY.IS_DOMAIN_OF_ID();

        _backTheLinks();
        _scheduleTheUpgrade();
        vm.expectEmit(true, true, true, true, address(PROXY));
        emit ERC1967Utils.Upgraded(implementation);
        vm.expectEmit(true, true, true, true, address(PROXY));
        emit QuestVoteEnforcer.DomainTreeInitialized(IS_DOMAIN_OF);
        _executeTheUpgrade();

        assertEq(_implementation(), implementation, "the upgrade did not land");
        assertEq(uint256(vm.load(address(PROXY), INITIALIZABLE)), 2, "not at version 2");
        assertEq(PROXY.IS_DOMAIN_OF_ID(), IS_DOMAIN_OF);
        assertEq(abi.encode(_config()), abi.encode(before), "a setting moved");
        assertEq(PROXY.owner(), SAFE);
        assertEq(PROXY.pauser(), pauser);
        assertEq(PROXY.timelock(), address(TIMELOCK));
        assertTrue(PROXY.isAdmin(SAFE), "the Safe is no longer an admin");
        assertFalse(PROXY.paused());
    }

    /// Nobody sets the tree again once the upgrade set it, not even the Timelock.
    function test_Upgrade_RevertWhen_TheTreeIsSetAgain() public {
        _backTheLinks();
        _upgrade();
        vm.prank(address(TIMELOCK));
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        PROXY.initializeDomainTree(IS_DOMAIN_OF);
    }

    ////////////////////////////// Votes across the upgrade //////////////////////////////

    /// Before the upgrade the live enforcer reads the new args as it reads its own: their first
    /// fields are the v2 args' fields, and it ignores the path. So the app sends one format to both
    /// versions (spec ADR 0157): a delegate's vote and an own vote pass with it on the v2 proxy.
    function test_BeforeUpgrade_TheLiveEnforcerVotesWithTheNewArgs() public {
        assertEq(_implementation(), V2_IMPLEMENTATION, "the proxy does not run v2");
        Delegation memory voice = _delegate(owner, delegate.dm, collection, CAP, 1);
        uint256 before = vault.getShares(owner.wallet, entryOnQuest1, curveId);
        _redeemAs(
            delegate.dm,
            _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_1))),
            _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE))
        );
        assertTrue(PROXY.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the delegate's vote is not recorded");
        assertGt(vault.getShares(owner.wallet, entryOnQuest1, curveId), before, "no shares from the delegate's vote");

        before = vault.getShares(owner.wallet, entryOnQuest2, curveId);
        _redeemAs(
            owner.dm,
            _asList(_context(_chain1(_link(owner)), _args(QUEST_2))),
            _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE))
        );
        assertGt(vault.getShares(owner.wallet, entryOnQuest2, curveId), before, "no shares from the own vote");
    }

    /// A delegation signed before the upgrade, with the v2 terms, votes on quest 1 with the v2
    /// args; after the upgrade its use on quest 1 stays, and it votes on quest 2 with the path to
    /// the DAO, at depth 5 (spec ADRs 0110, 0153).
    function test_Upgrade_ADelegationSignedBeforeVotesAfterAndItsUseStays() public {
        Delegation memory voice = _delegate(owner, delegate.dm, collection, CAP, 1);
        _redeemAs(
            delegate.dm,
            _asList(_context(_chain2(voice, _link(owner)), _v2Args(QUEST_1))),
            _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE))
        );
        assertTrue(PROXY.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the v2 vote is not recorded");

        _backTheLinks();
        _upgrade();
        assertTrue(PROXY.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the use was lost");
        bytes[] memory again = _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_1)));
        bytes[] memory exec1 = _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(voice), QUEST_1)
        );
        _redeemAs(delegate.dm, again, exec1);

        uint256 before = vault.getShares(owner.wallet, entryOnQuest2, curveId);
        bool ok = _redeemOp(
            delegate,
            _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_2))),
            _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE))
        );
        assertTrue(ok, "the delegation signed before the upgrade does not vote");
        assertGt(vault.getShares(owner.wallet, entryOnQuest2, curveId), before, "no shares on the owner");
    }

    /// After the upgrade the v2 args no longer decode: read as the new ones, an offset of theirs
    /// asks for more memory than exists, and the vote reverts with a panic, moving nothing. The app
    /// sends the new args to both versions (spec ADR 0157), so only a page loaded before that
    /// release still sends these.
    function test_Upgrade_RevertWhen_TheAppStillSendsTheV2Args() public {
        _backTheLinks();
        _upgrade();
        Delegation memory voice = _delegate(owner, delegate.dm, collection, CAP, 1);
        bytes[] memory ctx = _asList(_context(_chain2(voice, _link(owner)), _v2Args(QUEST_1)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE));
        uint256 before = vault.getShares(owner.wallet, entryOnQuest1, curveId);
        vm.expectRevert(stdError.memOverflowError);
        _redeemAs(delegate.dm, ctx, exec);
        assertEq(vault.getShares(owner.wallet, entryOnQuest1, curveId), before, "the vote moved shares");
    }

    /// An own vote, signed before the upgrade, and a delegation signed after it with the new
    /// terms, on the DAO two levels deep, both vote on the quests (spec ADRs 0152, 0153).
    function test_Upgrade_AnOwnVoteAndANewDelegationVoteOnTheQuests() public {
        _backTheLinks();
        _upgrade();
        bool own = _redeemOp(
            owner,
            _asList(_context(_chain1(_link(owner)), _args(QUEST_2))),
            _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE))
        );
        assertTrue(own, "the own vote failed");
        assertGt(vault.getShares(owner.wallet, entryOnQuest2, curveId), 0, "no shares from the own vote");

        Delegation memory voice = _delegateWithDepth(owner, delegate.dm, dao, 2, 2);
        bool delegated = _redeemOp(
            delegate,
            _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_1))),
            _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE))
        );
        assertTrue(delegated, "the new delegation does not vote");
        assertTrue(PROXY.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the use is not recorded");
    }

    /// Until the Safe backs the links, no vote passes after the upgrade, the owner's own included:
    /// batch 1 goes before batch 2 (spec ADRs 0150, 0154).
    function test_Upgrade_RevertWhen_TheSafeHasNotBackedTheLinks() public {
        if (vault.getShares(SAFE, QUEST_2_LINK, curveId) > 0) vm.skip(true, "the Safe backs the link at the fork's block");
        _upgrade();
        bytes[] memory ctx = _asList(_context(_chain1(_link(owner)), _args(QUEST_2)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, QUEST_2_LINK, SAFE));
        _redeemAs(owner.dm, ctx, exec);
    }

    ////////////////////////////// A domain added after the upgrade //////////////////////////////

    /// The Safe adds a domain beside the quests and a scheduled domain under it, with no new
    /// upgrade: a delegation on the DAO two levels deep, signed before the domain existed, votes
    /// there by the quests' rules; one level deep it does not reach it; a delegation on the quests
    /// does not cover it (spec ADRs 0150, 0153, 0154).
    function test_Upgrade_ADomainAddedAfterwardsVotesByTheSameRules() public {
        _backTheLinks();
        _upgrade();
        Delegation memory deep = _delegateWithDepth(owner, delegate.dm, dao, 2, 3);
        Delegation memory shallow = _delegateWithDepth(owner, delegate.dm, dao, 1, 4);
        Delegation memory onTheQuests = _delegate(owner, delegate.dm, collection, CAP, 5);

        bytes32 domain = _atom(fixtures, "upgrade-fork-fixture: a domain beside the quests");
        bytes32 session = _atom(fixtures, "upgrade-fork-fixture: a scheduled domain under it");
        _linkBy(SAFE, domain, IS_DOMAIN_OF, dao);
        _linkBy(SAFE, session, subdomainOf, domain);
        _scheduleBy(SAFE, session, start, end);
        bytes32 term = _triple(fixtures, entry1, BEST_OF, session);
        bytes memory args = _argsOnPath(session, _two(domain, dao));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, term, VOTE));

        bytes[] memory ctx = _asList(_context(_chain2(shallow, _link(owner)), args));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.SessionTooDeep.selector, 2, 1));
        _redeemAs(delegate.dm, ctx, exec);

        ctx = _asList(_context(_chain2(onTheQuests, _link(owner)), args));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, collection));
        _redeemAs(delegate.dm, ctx, exec);

        _redeemAs(delegate.dm, _asList(_context(_chain2(deep, _link(owner)), args)), exec);
        assertGt(vault.getShares(owner.wallet, term, curveId), 0, "the vote in the new domain did not land");
        assertTrue(PROXY.isUsed(address(MANAGER), _hash(deep), session), "the use is not recorded");
    }

    /// The settings `initialize` set, read through the proxy.
    function _config() internal view returns (QuestVoteEnforcer.Config memory c) {
        c.multiVault = PROXY.MULTI_VAULT();
        c.delegationManager = PROXY.DELEGATION_MANAGER();
        c.daoId = PROXY.DAO_ID();
        c.collectionId = PROXY.COLLECTION_ID();
        c.bestOfId = PROXY.BEST_OF_ID();
        c.subdomainOfId = PROXY.SUBDOMAIN_OF_ID();
        c.startsOnId = PROXY.STARTS_ON_ID();
        c.endsOnId = PROXY.ENDS_ON_ID();
        c.delegateOpens = PROXY.DELEGATE_OPENS();
        c.delegateCloses = PROXY.DELEGATE_CLOSES();
    }
}
