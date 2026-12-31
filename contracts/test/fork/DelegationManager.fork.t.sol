// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";

import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {Delegation, Caveat} from "@delegation-framework/utils/Types.sol";
import {DeleGatorCore} from "@delegation-framework/DeleGatorCore.sol";
import {HybridDeleGator} from "@delegation-framework/HybridDeleGator.sol";
import {MultiSigDeleGator} from "@delegation-framework/MultiSigDeleGator.sol";

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";
import {EnforcerProxy} from "../utils/EnforcerProxy.sol";
import {NestingEnforcerMock} from "../mocks/NestingEnforcerMock.sol";
import {PermissiveEnforcerMock} from "../mocks/PermissiveEnforcerMock.sol";
import {DelegationFork} from "./DelegationFork.sol";

/// @notice Fork suite of the delegation manager (spec/plan/delegation-account.md, ADRs 0032-0034)
///         on Intuition testnet 13579: voting accounts and delegation managers deployed by the
///         canonical SimpleFactory at their derived addresses, browser keys that sign delegations
///         and submit their DM's user operations themselves, the manager link with the
///         framework's three caveats (spec ADR 0130), own votes, the brief's chain (owners to Saulo
///         to Z) and every revocation, through the enforcer's proxy (spec ADR 0110). Runs only when
///         `INTUITION_TESTNET_RPC` is set, against a local anvil fork; skipped otherwise.
contract DelegationManagerForkTest is DelegationFork {
    // The indexed testnet MultiVault (spec ADR 0003) and the quests level on 13579 (spec ADR 0008),
    // as in QuestVoteEnforcer.fork.t.sol.
    IMultiVault internal constant TESTNET_VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    bytes32 internal constant TESTNET_COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    uint256 internal constant OWNERS = 8;

    // Testnet has no `is subdomain of` nor `is domain of` atom until the graph script creates them
    // (spec ADRs 0134, 0154): fixture atoms stand in.
    bytes32 internal subdomainOf;
    bytes32 internal isDomainOf;
    bytes32 internal quest;
    bytes32 internal quest2;
    bytes32 internal triple1;
    bytes32 internal quest2Triple;

    User internal max;
    User internal saulo;
    User internal z;
    User[] internal owners;

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 13579, "not the Intuition testnet");
        _checkTheFramework();
        vault = TESTNET_VAULT;
        collection = TESTNET_COLLECTION;
        (, curveId) = vault.getBondingCurveConfig();

        address fixtures = makeAddr("fixtureCreator");
        vm.deal(fixtures, 100 ether);
        // Testnet has no DAO triple, so the fork creates one (fork state only).
        dao = _triple(
            fixtures,
            _atom(fixtures, "delegation-manager-fork-fixture: DAO"),
            _atom(fixtures, "delegation-manager-fork-fixture: of"),
            _atom(fixtures, "delegation-manager-fork-fixture: intuition.box")
        );
        subdomainOf = _atom(fixtures, "delegation-manager-fork-fixture: is subdomain of");
        isDomainOf = _atom(fixtures, "delegation-manager-fork-fixture: is domain of");

        admin = makeAddr("questAdmin1");
        address[] memory admins = new address[](1);
        admins[0] = admin;
        enforcer = EnforcerProxy.deploy(
            new QuestVoteEnforcer(),
            QuestVoteEnforcer.Config({
                multiVault: vault,
                delegationManager: MANAGER,
                daoId: dao,
                collectionId: collection,
                bestOfId: BEST_OF,
                subdomainOfId: subdomainOf,
                isDomainOfId: isDomainOf,
                startsOnId: STARTS_ON,
                endsOnId: ENDS_ON,
                delegateOpens: OPENS,
                delegateCloses: CLOSES
            }),
            makeAddr("safe"),
            makeAddr("timelock"),
            makeAddr("safe"),
            admins
        );
        vm.label(address(enforcer), "QuestVoteEnforcerProxy");
        vm.deal(admin, 10 ether);

        quest = _atom(fixtures, "delegation-manager-fork-fixture: quest");
        quest2 = _atom(fixtures, "delegation-manager-fork-fixture: quest 2");
        entry1 = _atom(fixtures, "delegation-manager-fork-fixture: entry 1");
        // Each quest was a proposal, then an admin scheduled it and it became one of the quests,
        // which hang from the DAO, by links the admin holds (spec ADRs 0134, 0150, 0154).
        _triple(fixtures, quest, BEST_OF, collection);
        _triple(fixtures, quest2, BEST_OF, collection);
        _linkBy(admin, collection, isDomainOf, dao);
        _linkBy(admin, quest, subdomainOf, collection);
        _linkBy(admin, quest2, subdomainOf, collection);
        triple1 = _triple(fixtures, entry1, BEST_OF, quest);
        quest2Triple = _triple(fixtures, entry1, BEST_OF, quest2);

        // Started 3 days ago, ends in 2: the delegation window is open now (ADR 0002).
        start = block.timestamp - 3 days;
        end = block.timestamp + 2 days;
        _scheduleBy(admin, quest, start, end);
        _scheduleBy(admin, quest2, start, end);

        _onboard(max, "max");
        _onboard(saulo, "saulo");
        _onboard(z, "z");
        for (uint256 i; i < OWNERS; ++i) {
            owners.push();
            _onboard(owners[i], string.concat("owner", vm.toString(i)));
        }
    }

    ////////////////////////////// Accounts //////////////////////////////

    /// The voting account at the address the enforcer derives (and the Smart Accounts Kit
    /// computes): the live 13579 account of 0xb466…0c0C, deployed by the app.
    function test_Fork_VotingAccountOf_MatchesALiveTestnetAccount() public view {
        address live = 0x09defE204eD525D3F2F2dce7e78C9EEDE8bbf9b2;
        assertGt(live.code.length, 0, "live account missing");
        assertEq(enforcer.votingAccountOf(0xb4667140BD5DEAbf77348CBddB7C5F8340198c0C), live);
        assertEq(HybridDeleGator(payable(live)).owner(), 0xb4667140BD5DEAbf77348CBddB7C5F8340198c0C);
    }

    /// Setup lands every account where the wallet derives it; the DM holds nothing and has
    /// exactly the wallet and the browser key as signers, threshold 1.
    function test_Fork_Setup_AccountsAtTheirDerivedAddresses() public view {
        assertEq(max.va, enforcer.votingAccountOf(max.wallet));
        assertEq(max.dm, _dmOf(max.wallet));
        assertEq(HybridDeleGator(payable(max.va)).owner(), max.wallet);
        assertTrue(MultiSigDeleGator(payable(max.dm)).isSigner(max.wallet));
        assertTrue(MultiSigDeleGator(payable(max.dm)).isSigner(max.key));
        assertEq(MultiSigDeleGator(payable(max.dm)).getSignersCount(), 2);
        assertEq(MultiSigDeleGator(payable(max.dm)).getThreshold(), 1);
        assertEq(max.dm.balance, 0, "the DM holds TRUST");
    }

    /// The browser key submits its DM's user operation with zero fees: the DM pays no prefund
    /// (it holds nothing), the key pays the transaction gas as sender.
    function test_Fork_KeySubmitsItsDMsUserOpWithZeroFees() public {
        uint256 entryPointDeposit = ENTRY_POINT.balanceOf(max.dm);
        Delegation[] memory chain = _chain1(_link(max));
        bool ok = _redeemOp(max, _asList(_context(chain, _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE)));
        assertTrue(ok, "own vote op failed");
        assertEq(max.dm.balance, 0, "the DM paid");
        assertEq(ENTRY_POINT.balanceOf(max.dm), entryPointDeposit, "the DM's deposit moved");
    }

    /// A delegation to a DM that is not deployed yet: the address is known from the wallet, the
    /// delegate sets up later and votes (plan "Accounts").
    function test_Fork_DelegationToADMNotYetDeployed() public {
        (address lateWallet, uint256 latePk) = makeAddrAndKey("late");
        address lateDm = _dmOf(lateWallet);
        assertEq(lateDm.code.length, 0, "already deployed");
        Delegation memory d = _delegate(max, lateDm, quest, CAP, 100);

        User storage late = owners.push();
        late.wallet = lateWallet;
        late.pk = latePk;
        (late.key, late.keyPk) = makeAddrAndKey("late-key");
        late.dm = _deployDm(lateWallet);
        assertEq(late.dm, lateDm);
        vm.deal(late.key, 1 ether);
        assertTrue(_op(late.dm, latePk, abi.encodeCall(MultiSigDeleGator.addSigner, (late.key)), lateWallet));

        bool ok = _redeemOp(
            late,
            _asList(_context(_chain2(d, _link(max)), _args(quest))),
            _asList(_depositExec(max.wallet, triple1, VOTE))
        );
        assertTrue(ok, "late delegate could not vote");
        assertGt(vault.getShares(max.wallet, triple1, curveId), 0);
    }

    ////////////////////////////// Own votes //////////////////////////////

    /// Popup-free own vote: the browser key redeems the manager link alone, before the window,
    /// above the manager cap, twice on the same quest; the shares land on the wallet and the VA pays.
    function test_Fork_OwnVote_BeforeTheWindowAboveTheCapTwice() public {
        vm.warp(start + OPENS - 1);
        uint256 vaBefore = max.va.balance;
        bytes memory ctx = _context(_chain1(_link(max)), _args(quest));
        assertTrue(_redeemOp(max, _asList(ctx), _asList(_depositExec(max.wallet, triple1, 2 ether))));
        assertTrue(_redeemOp(max, _asList(ctx), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertEq(vaBefore - max.va.balance, 2 ether + VOTE, "VA did not pay");
        assertGt(vault.getShares(max.wallet, triple1, curveId), 0, "shares not on the wallet");
        assertEq(vault.getShares(max.dm, triple1, curveId), 0);
        assertEq(vault.getShares(max.va, triple1, curveId), 0);
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(_link(max)), quest));
    }

    /// A stolen key can spend the budget only as the owner's own votes: a deposit for someone
    /// else, a transfer out or a redeem all revert.
    function test_Fork_RevertWhen_OwnVoteSendsTheBudgetElsewhere() public {
        address thief = makeAddr("thief");
        bytes memory ctx = _context(_chain1(_link(max)), _args(quest));

        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidReceiver.selector, thief, max.wallet));
        _redeemAs(max.dm, _asList(ctx), _asList(_depositExec(thief, triple1, VOTE)));

        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.InvalidTarget.selector, thief));
        _redeemAs(max.dm, _asList(ctx), _asList(abi.encodePacked(thief, VOTE, "")));

        bytes memory redeemExec = abi.encodePacked(
            address(vault), uint256(0), abi.encodeCall(IMultiVault.redeem, (max.wallet, triple1, curveId, 1, 0))
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, max.dm, max.wallet));
        _redeemAs(max.dm, _asList(ctx), _asList(redeemExec));
    }

    /// An own vote is on the vault's default curve (spec ADR 0128): a stolen key cannot spend the
    /// budget on another curve, where it would raise an earlier buyer's shares. An accomplice buys
    /// on curve 2 first; the own vote of the whole budget there reverts, and the voting account
    /// keeps its TRUST.
    function test_Fork_RevertWhen_OwnVoteIsOnAnotherCurve() public {
        uint256 otherCurve = 2;
        assertTrue(curveId != otherCurve, "curve 2 is the default");
        address accomplice = makeAddr("accomplice");
        vm.deal(accomplice, 2 ether);
        vm.prank(accomplice);
        vault.deposit{value: 1 ether}(accomplice, triple1, otherCurve, 0);
        assertGt(vault.getShares(accomplice, triple1, otherCurve), 0, "the accomplice bought nothing");

        uint256 vaBefore = max.va.balance;
        bytes[] memory ctx = _asList(_context(_chain1(_link(max)), _args(quest)));
        bytes memory exec = abi.encodePacked(
            address(vault), vaBefore, abi.encodeCall(IMultiVault.deposit, (max.wallet, triple1, otherCurve, 0))
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, otherCurve, curveId));
        _redeemAs(max.dm, ctx, _asList(exec));
        assertEq(max.va.balance, vaBefore, "the voting account paid");
        assertEq(vault.getShares(max.wallet, triple1, otherCurve), 0, "the wallet holds shares on curve 2");
    }

    /// A failed own vote through a user operation does not revert `handleOps`: the EntryPoint
    /// reports it (the app reads `success` and the revert reason).
    function test_Fork_FailedUserOpIsReportedNotReverted() public {
        bytes memory ctx = _context(_chain1(_link(max)), _args(quest));
        assertFalse(_redeemOp(max, _asList(ctx), _asList(_depositExec(makeAddr("thief"), triple1, VOTE))));
    }

    ////////////////////////////// The brief's chain //////////////////////////////

    /// The brief: every owner delegates to Saulo's DM, Saulo relays each voice to Z's DM, Z casts
    /// all of them in one user operation submitted by Z's key. Shares land on each owner's wallet.
    function test_Fork_Brief_OwnersToSauloToZ_OneUserOp() public {
        bytes[] memory contexts = new bytes[](OWNERS);
        bytes[] memory execs = new bytes[](OWNERS);
        for (uint256 i; i < OWNERS; ++i) {
            User storage o = owners[i];
            Delegation memory toSaulo = _delegate(o, saulo.dm, collection, CAP, 10 + i);
            Delegation memory toZ = _relay(saulo, toSaulo, z.dm, quest, CAP, 20 + i);
            Delegation[] memory chain = new Delegation[](3);
            chain[0] = toZ;
            chain[1] = toSaulo;
            chain[2] = _link(o);
            contexts[i] = _context(chain, _args(quest));
            execs[i] = _depositExec(o.wallet, triple1, VOTE);
        }
        uint256 gasBefore = gasleft();
        bool ok = _redeemOp(z, contexts, execs);
        emit log_named_uint("gas: Z casts 8 relayed voices in one user op", gasBefore - gasleft());
        assertTrue(ok, "Z's batch failed");
        for (uint256 i; i < OWNERS; ++i) {
            assertGt(vault.getShares(owners[i].wallet, triple1, curveId), 0, "owner has no shares");
            assertEq(vault.getShares(z.wallet, triple1, curveId), 0);
        }
    }

    /// Two delegates of Max vote on the same quest: the shared manager link sets no use flag, each
    /// delegation sets its own.
    function test_Fork_TwoDelegatesOfMaxVoteOnTheSameQuest() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        Delegation memory toZ = _delegate(max, z.dm, collection, CAP, 2);
        assertTrue(_redeemOp(saulo, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertTrue(_redeemOp(z, _asList(_context(_chain2(toZ, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(toSaulo), quest));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(toZ), quest));
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(_link(max)), quest));
    }

    /// Saulo votes once per quest with Max's voice; after Saulo voted, Z's relay of the same voice
    /// is spent on that quest too (one use per link and quest), and still works on another quest.
    function test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        Delegation memory toZ = _relay(saulo, toSaulo, z.dm, collection, CAP, 2);
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        _redeemAs(saulo.dm, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec));

        bytes[] memory again = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(toSaulo), quest));
        _redeemAs(saulo.dm, again, _asList(exec));

        Delegation[] memory relayChain = _chain3(toZ, toSaulo, _link(max));
        bytes[] memory viaZ = _asList(_context(relayChain, _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(toSaulo), quest));
        _redeemAs(z.dm, viaZ, _asList(exec));

        _redeemAs(z.dm, _asList(_context(relayChain, _args(quest2))), _asList(_depositExec(max.wallet, quest2Triple, VOTE)));
    }

    /// A DAO delegation (ADR 0112) between delegation managers votes once on each quest.
    function test_Fork_DaoDelegation_VotesOnEachQuestThroughTheManagers() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, dao, CAP, 3);
        bytes[] memory onQuest = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        bytes[] memory onQuest2 = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest2)));
        assertTrue(_redeemOp(saulo, onQuest, _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertTrue(_redeemOp(saulo, onQuest2, _asList(_depositExec(max.wallet, quest2Triple, VOTE))));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(toSaulo), quest));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(toSaulo), quest2));
        assertGt(vault.getShares(max.wallet, quest2Triple, curveId), 0, "shares not on the wallet");
    }

    /// The Safe's pause (ADR 0110) stops the owner's own vote through the manager link and every
    /// delegated vote; unpausing lets both through again.
    function test_Fork_RevertWhen_PausedOwnAndDelegatedVotes() public {
        vm.prank(makeAddr("safe"));
        enforcer.pause();
        bytes[] memory own = _asList(_context(_chain1(_link(max)), _args(quest)));
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 4);
        bytes[] memory delegated = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);

        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _redeemAs(max.dm, own, _asList(exec));
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _redeemAs(saulo.dm, delegated, _asList(exec));
        // Through the browser key's user operation, the EntryPoint reports the failure and its
        // reason.
        (bool success, bytes memory reason) = _redeemOpResult(max, own, _asList(exec));
        assertFalse(success);
        assertEq(reason, abi.encodeWithSelector(PausableUpgradeable.EnforcedPause.selector));

        vm.prank(makeAddr("safe"));
        enforcer.unpause();
        assertTrue(_redeemOp(max, own, _asList(exec)));
        assertTrue(_redeemOp(saulo, delegated, _asList(exec)));
    }

    /// The manager link caps every delegated vote of the owner per execution; the delegation's
    /// own cap applies too; a delegated vote waits for the window.
    function test_Fork_RevertWhen_DelegatedVoteBreaksTheCapsOrTheWindow() public {
        Delegation memory wide = _delegate(max, saulo.dm, collection, type(uint256).max, 1);
        bytes[] memory ctx = _asList(_context(_chain2(wide, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, MANAGER_CAP + 1, MANAGER_CAP));
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, MANAGER_CAP + 1)));

        Delegation memory narrow = _delegate(max, z.dm, collection, CAP, 2);
        ctx = _asList(_context(_chain2(narrow, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _redeemAs(z.dm, ctx, _asList(_depositExec(max.wallet, triple1, CAP + 1)));

        vm.warp(start + OPENS - 1);
        ctx = _asList(_context(_chain2(narrow, _link(max)), _args(quest)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, start, end, start + OPENS - 1)
        );
        _redeemAs(z.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// A quest-scoped delegation votes on its quest only (ADR 0031), through the DM chain too.
    function test_Fork_RevertWhen_QuestScopedDelegationVotesElsewhere() public {
        Delegation memory d = _delegate(max, saulo.dm, quest, CAP, 1);
        bytes[] memory ctx = _asList(_context(_chain2(d, _link(max)), _args(quest2)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, quest2Triple, VOTE)));
    }

    ////////////////////////////// Forged links //////////////////////////////

    /// A browser key cannot sign a manager link: as the VA it fails ERC-1271 (the VA's owner is the
    /// wallet), as its own DM the enforcer refuses a manager link not from the wallet's VA.
    function test_Fork_RevertWhen_TheKeySignsAManagerLink() public {
        Delegation memory asVa = _sign(
            max.keyPk, _delegation(max.va, saulo.dm, ROOT_AUTHORITY, _managerCaveats(max.wallet, saulo.dm), 50)
        );
        bytes[] memory ctx = _asList(_context(_chain1(asVa), _args(quest)));
        vm.expectRevert(IDelegationManager.InvalidERC1271Signature.selector);
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));

        Delegation memory asDm = _sign(
            max.keyPk, _delegation(max.dm, saulo.dm, ROOT_AUTHORITY, _managerCaveats(max.wallet, saulo.dm), 51)
        );
        ctx = _asList(_context(_chain1(asDm), _args(quest)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, max.dm, max.va)
        );
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// Someone's VA signs a manager link naming Max's wallet: the enforcer recomputes Max's VA.
    function test_Fork_RevertWhen_AnotherVASignsAManagerLinkForMax() public {
        Delegation memory forged =
            _sign(saulo.pk, _delegation(saulo.va, saulo.dm, ROOT_AUTHORITY, _managerCaveats(max.wallet, saulo.dm), 52));
        bytes[] memory ctx = _asList(_context(_chain1(forged), _args(quest)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector, saulo.va, max.va)
        );
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// A delegation from Max's DM with no manager link under it runs on the DM, which holds
    /// nothing and is not approved on the vault: it cannot move anyone's TRUST.
    function test_Fork_RevertWhen_ADMDelegatesWithoutAManagerLink() public {
        Delegation memory rootless = _sign(
            max.keyPk, _delegation(max.dm, saulo.dm, ROOT_AUTHORITY, _only(_qve(max.wallet, collection, CAP)), 53)
        );
        bytes[] memory ctx = _asList(_context(_chain1(rootless), _args(quest)));
        // The DM holds nothing: the value call fails before the vault, with empty revert data.
        vm.expectRevert(bytes(""));
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
        assertEq(vault.getShares(max.wallet, triple1, curveId), 0);
    }

    /// Saulo cannot redeem Max's manager link (it names Max's DM as delegate).
    function test_Fork_RevertWhen_AnotherDMRedeemsTheManagerLink() public {
        bytes[] memory ctx = _asList(_context(_chain1(_link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.InvalidDelegate.selector);
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    ////////////////////////////// The framework's caveats on the manager link (spec ADR 0130) //////////////////////////////

    /// The manager link carries ADR 0130's table byte for byte, in its order: the core builds and
    /// verifies it the same way.
    function test_Fork_ManagerLink_CarriesTheFrameworksThreeCaveatsInOrder() public view {
        Caveat[] memory c = _link(max).caveats;
        assertEq(c.length, 4);
        assertEq(c[0].enforcer, address(enforcer));
        assertEq(c[1].enforcer, ALLOWED_TARGETS);
        assertEq(c[1].terms, abi.encodePacked(address(vault)));
        assertEq(c[2].enforcer, ALLOWED_METHODS);
        assertEq(c[2].terms, hex"2fb1d270dea9423a");
        assertEq(c[3].enforcer, ALLOWED_CALLDATA);
        assertEq(c[3].terms, abi.encodePacked(uint256(4), uint256(uint160(max.wallet))));
        for (uint256 i; i < c.length; ++i) {
            assertEq(c[i].args, "");
        }
    }

    /// The Timelock runs an upgrade to a version whose every hook passes (its 7-day delay is the
    /// enforcer fork suite's, `_upgradeThroughTheTimelock`).
    function _upgradeToAPermissiveVersion() internal {
        address timelock = makeAddr("timelock");
        address permissive = address(new PermissiveEnforcerMock(timelock));
        vm.prank(timelock);
        enforcer.upgradeToAndCall(permissive, "");
    }

    /// Behind a version whose hooks all pass, a delegation signed before the upgrade moves none of
    /// the voting account's TRUST out: a transfer, a call to the voting account itself, another
    /// vault method and a deposit for another receiver, single or batch, each revert on one of the
    /// framework's caveats. A deposit for the owner still goes through: the residual ADR 0130
    /// leaves to the members watching the Timelock.
    function test_Fork_APermissiveVersionCanOnlyDepositForTheOwner() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        // Saulo lets Max's voting account deposit for him: the vault alone would take it.
        vm.prank(saulo.wallet);
        vault.approve(max.va, 1);
        _upgradeToAPermissiveVersion();
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        uint256 budget = max.va.balance;

        vm.expectRevert(bytes("AllowedTargetsEnforcer:target-address-not-allowed"));
        _redeemAs(saulo.dm, ctx, _asList(abi.encodePacked(saulo.wallet, budget, "")));

        bytes memory takeOver = abi.encodeCall(HybridDeleGator.transferOwnership, (saulo.wallet));
        vm.expectRevert(bytes("AllowedTargetsEnforcer:target-address-not-allowed"));
        _redeemAs(saulo.dm, ctx, _asList(abi.encodePacked(max.va, uint256(0), takeOver)));

        bytes memory redeemExec = abi.encodePacked(
            address(vault), uint256(0), abi.encodeCall(IMultiVault.redeem, (max.wallet, triple1, curveId, 1, 0))
        );
        vm.expectRevert(bytes("AllowedMethodsEnforcer:method-not-allowed"));
        _redeemAs(saulo.dm, ctx, _asList(redeemExec));

        vm.expectRevert(bytes("AllowedCalldataEnforcer:invalid-calldata"));
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(saulo.wallet, triple1, budget)));

        vm.expectRevert(bytes("AllowedCalldataEnforcer:invalid-calldata"));
        _redeemAs(saulo.dm, ctx, _asList(_depositBatchExec(saulo.wallet, triple1, budget)));

        assertEq(max.va.balance, budget, "the voting account paid");
        assertEq(HybridDeleGator(payable(max.va)).owner(), max.wallet, "the voting account changed hands");
        assertEq(vault.getShares(saulo.wallet, triple1, curveId), 0, "shares on the delegate");

        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
        assertEq(budget - max.va.balance, VOTE, "the deposit for the owner did not go through");
        assertGt(vault.getShares(max.wallet, triple1, curveId), 0, "shares not on the owner's wallet");
    }

    /// The control: the same version drains a voting account whose manager link carries the
    /// enforcer alone, as before ADR 0130. The framework's caveats are what stops it above.
    function test_Fork_APermissiveVersionDrainsALinkWithoutTheCaveats() public {
        Delegation memory bare =
            _sign(max.pk, _delegation(max.va, max.dm, ROOT_AUTHORITY, _only(_managerQve(max.wallet, max.dm)), 60));
        Delegation memory toSaulo =
            _sign(max.keyPk, _delegation(max.dm, saulo.dm, _hash(bare), _only(_qve(max.wallet, collection, CAP)), 61));
        _upgradeToAPermissiveVersion();
        uint256 budget = max.va.balance;
        uint256 sauloBefore = saulo.wallet.balance;
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, bare), _args(quest)));
        _redeemAs(saulo.dm, ctx, _asList(abi.encodePacked(saulo.wallet, budget, "")));
        assertEq(max.va.balance, 0, "the voting account kept its TRUST");
        assertEq(saulo.wallet.balance - sauloBefore, budget, "the delegate did not take the budget");
    }

    ////////////////////////////// Revocation //////////////////////////////

    /// Revoking one delegation: the browser key signs and submits the DM's `disableDelegation`;
    /// Saulo's vote and Z's relay stop, Max's own vote and other delegations go on.
    function test_Fork_RevokeOne_ByTheBrowserKey() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        Delegation memory toZ = _delegate(max, z.dm, collection, CAP, 2);
        Delegation memory relay = _relay(saulo, toSaulo, z.dm, collection, CAP, 3);
        assertTrue(_op(max.dm, max.keyPk, abi.encodeCall(DeleGatorCore.disableDelegation, (toSaulo)), max.key));
        assertTrue(MANAGER.disabledDelegations(_hash(toSaulo)));

        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain3(relay, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(z.dm, ctx, _asList(exec));

        _redeemAs(z.dm, _asList(_context(_chain2(toZ, _link(max)), _args(quest))), _asList(exec));
        _redeemAs(max.dm, _asList(_context(_chain1(_link(max)), _args(quest))), _asList(exec));
    }

    /// Revoke everything: the wallet disables the manager link through the VA; every chain through
    /// Max's DM stops, own votes included.
    function test_Fork_RevokeAll_ByTheWalletThroughTheVA() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        assertTrue(_op(max.va, max.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(max))), max.wallet));

        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain1(_link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(max.dm, ctx, _asList(exec));
    }

    /// A relay carrier revokes its relay with its own key; the parent delegation stays usable.
    function test_Fork_RevokeRelay_ByTheCarrier() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        Delegation memory relay = _relay(saulo, toSaulo, z.dm, collection, CAP, 2);
        assertTrue(_op(saulo.dm, saulo.keyPk, abi.encodeCall(DeleGatorCore.disableDelegation, (relay)), saulo.key));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain3(relay, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(z.dm, ctx, _asList(exec));
        _redeemAs(saulo.dm, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec));
    }

    /// Only Max's DM revokes Max's delegation: Saulo's DM disabling it is refused.
    function test_Fork_RevertWhen_TheDelegateRevokesTheDelegatorsDelegation() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        vm.expectRevert(IDelegationManager.InvalidDelegator.selector);
        vm.prank(saulo.dm);
        MANAGER.disableDelegation(toSaulo);
    }

    ////////////////////////////// Keys //////////////////////////////

    /// The DM checks ERC-1271 against its signers at redemption: removing a key voids every
    /// delegation it signed (the wallet must re-sign them with a new key).
    function test_Fork_RemovingAKeyVoidsTheDelegationsItSigned() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        assertTrue(_op(max.dm, max.pk, abi.encodeCall(MultiSigDeleGator.removeSigner, (max.key)), max.wallet));
        assertFalse(MultiSigDeleGator(payable(max.dm)).isSigner(max.key));
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.InvalidERC1271Signature.selector);
        _redeemAs(saulo.dm, ctx, _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// A new browser key, added by the wallet, signs delegations at once; the manager link
    /// (signed by the wallet through the VA) is unaffected by key changes.
    function test_Fork_ANewKeySignsAfterTheWalletAddsIt() public {
        (address key2, uint256 key2Pk) = makeAddrAndKey("max-key-2");
        assertTrue(_op(max.dm, max.pk, abi.encodeCall(MultiSigDeleGator.replaceSigner, (max.key, key2)), max.wallet));
        Delegation memory d = _sign(
            key2Pk, _delegation(max.dm, saulo.dm, _hash(_link(max)), _only(_qve(max.wallet, collection, CAP)), 9)
        );
        _redeemAs(
            saulo.dm,
            _asList(_context(_chain2(d, _link(max)), _args(quest))),
            _asList(_depositExec(max.wallet, triple1, VOTE))
        );
    }

    /// FINDING: with threshold 1 a stolen browser key can remove the wallet from the DM's signers.
    /// The wallet keeps its kill switch: it disables the manager link through the VA, which the
    /// key cannot touch, and every chain through the hijacked DM stops.
    function test_Fork_StolenKeyRemovesTheWallet_WalletStillKillsEverything() public {
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 1);
        assertTrue(_op(max.dm, max.keyPk, abi.encodeCall(MultiSigDeleGator.removeSigner, (max.wallet)), makeAddr("thief")));
        assertFalse(MultiSigDeleGator(payable(max.dm)).isSigner(max.wallet), "the key could not remove the wallet");

        assertTrue(_op(max.va, max.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(max))), max.wallet));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain1(_link(max)), _args(quest)));
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeemAs(max.dm, ctx, _asList(exec));
    }

    ////////////////////////////// The delegate's manager link (spec ADR 0039) //////////////////////////////

    /// Max's voice names Saulo's manager link; Saulo relays to Z naming Z's. While both links live,
    /// Saulo and Z vote.
    function test_Fork_LinkedDelegation_VotesWhileTheDelegateLinkLives() public {
        Delegation memory toSaulo = _delegateLinked(max, saulo, collection, CAP, 1);
        Delegation memory toZ = _relayLinked(saulo, toSaulo, z, collection, CAP, 2);
        assertTrue(_redeemOp(saulo, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
        assertTrue(_redeemOp(z, _asList(_context(_chain3(toZ, toSaulo, _link(max)), _args(quest2))), _asList(_depositExec(max.wallet, quest2Triple, VOTE))));
    }

    /// Saulo's DM is taken over; Saulo's wallet disables its manager link. At once, the holder of
    /// Saulo's DM cannot use Max's voice, nor can Z through Saulo's relay; Max's own vote and Max's
    /// other delegations go on.
    function test_Fork_RevertWhen_TheDelegateDisablesItsManagerLink_VoicesStopAtOnce() public {
        Delegation memory toSaulo = _delegateLinked(max, saulo, collection, CAP, 1);
        Delegation memory toZ = _relayLinked(saulo, toSaulo, z, collection, CAP, 2);
        Delegation memory maxToZ = _delegateLinked(max, z, collection, CAP, 3);
        assertTrue(_op(saulo.dm, saulo.keyPk, abi.encodeCall(MultiSigDeleGator.removeSigner, (saulo.wallet)), makeAddr("thief")));
        assertTrue(_op(saulo.va, saulo.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(saulo))), saulo.wallet));

        bytes32 sauloLink = _hash(_link(saulo));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain2(toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, sauloLink));
        _redeemAs(saulo.dm, ctx, _asList(exec));
        ctx = _asList(_context(_chain3(toZ, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, sauloLink));
        _redeemAs(z.dm, ctx, _asList(exec));
        // A failed user operation from the thief's side reports the failure, nothing lands.
        assertFalse(_redeemOp(saulo, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec)));
        assertEq(vault.getShares(max.wallet, triple1, curveId), 0);

        _redeemAs(z.dm, _asList(_context(_chain2(maxToZ, _link(max)), _args(quest))), _asList(exec));
        _redeemAs(max.dm, _asList(_context(_chain1(_link(max)), _args(quest))), _asList(exec));
    }

    /// The next delegate disables its link: the relay naming it stops, the parent stays usable.
    function test_Fork_RevertWhen_TheRelaysDelegateDisablesItsLink() public {
        Delegation memory toSaulo = _delegateLinked(max, saulo, collection, CAP, 1);
        Delegation memory toZ = _relayLinked(saulo, toSaulo, z, collection, CAP, 2);
        assertTrue(_op(z.va, z.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(z))), z.wallet));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctx = _asList(_context(_chain3(toZ, toSaulo, _link(max)), _args(quest)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, _hash(_link(z))));
        _redeemAs(z.dm, ctx, _asList(exec));
        _redeemAs(saulo.dm, _asList(_context(_chain2(toSaulo, _link(max)), _args(quest))), _asList(exec));
    }

    /// The follow (ADR 0038): after Saulo moves to a new link, Max signs the same voice naming it and
    /// Saulo votes again.
    function test_Fork_AfterTheMove_ANewDelegationNamingTheNewLinkVotes() public {
        Delegation memory old = _delegateLinked(max, saulo, collection, CAP, 1);
        assertTrue(_op(saulo.va, saulo.pk, abi.encodeCall(DeleGatorCore.disableDelegation, (_link(saulo))), saulo.wallet));
        managerLinkOf[saulo.wallet] = abi.encode(
            _sign(saulo.pk, _delegation(saulo.va, saulo.dm, ROOT_AUTHORITY, _managerCaveats(saulo.wallet, saulo.dm), 1))
        );
        assertTrue(_op(max.dm, max.keyPk, abi.encodeCall(DeleGatorCore.disableDelegation, (old)), max.key));
        Delegation memory followed = _delegateLinked(max, saulo, collection, CAP, 2);
        assertTrue(_redeemOp(saulo, _asList(_context(_chain2(followed, _link(max)), _args(quest))), _asList(_depositExec(max.wallet, triple1, VOTE))));
    }

    ////////////////////////////// Open findings, skipped until fixed (spec ADR 0135) //////////////////////////////

    /// L-3 (the secure workflow pass, `contracts/audits/`): an admin who reschedules a quest while
    /// still holding its first schedule, in the order ADR 0011 leaves, gives a delegate one admin's
    /// start of the first session and end of the second (spec ADR 0121), a window over the gap
    /// between them. Property: a delegated vote happens only inside a window the admin set. The app
    /// is to redeem the old schedule before staking the new one; the enforcer accepts the gap.
    function test_Fork_OpenFinding_L3_NoDelegatedVoteBetweenTwoSchedulesOfOneAdmin() public {
        vm.skip(true, "L-3: one admin's first start and second end open the gap between two sessions");
        uint256 start2 = end + 7 days;
        uint256 end2 = start2 + 5 days;
        _dateBy(admin, quest, STARTS_ON, start2);
        _dateBy(admin, quest, ENDS_ON, end2);
        // A day after the first session ended, nine days before the second window opens.
        vm.warp(end + 1 days);
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 103);
        bytes memory ctx = _context(_chain2(toSaulo, _link(max)), _argsWith(quest, start, end2));
        vm.expectPartialRevert(QuestVoteEnforcer.OutsideDelegationWindow.selector);
        _redeemAs(saulo.dm, _asList(ctx), _asList(_depositExec(max.wallet, triple1, VOTE)));
    }

    /// I-1 (the secure workflow pass, `contracts/audits/`): the manager link sets no flag (spec ADR
    /// 0033), so "once per quest" rests on the enforcer each delegation carries. A delegation the
    /// delegation account signs without it (an agent signer, spec ADR 0105, a client bug, a stolen
    /// browser key) casts no delegated vote: the manager link requires the link below it to have
    /// run the enforcer in the same redemption (spec ADR 0167).
    function test_Fork_RevertWhen_ADelegationBelowTheManagerLinkCarriesNoEnforcer() public {
        Delegation memory bare =
            _sign(max.keyPk, _delegation(max.dm, saulo.dm, _hash(_link(max)), new Caveat[](0), 104));
        bytes memory ctx = _context(_chain2(bare, _link(max)), _args(quest));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationWithoutEnforcer.selector, max.dm));
        _redeemAs(saulo.dm, _asList(ctx), _asList(exec));
    }

    /// I-1, two chains in one call: the record the enforced chain leaves is used up by its own
    /// manager link, so the bare chain after it in the same redemption is still refused (spec ADR
    /// 0167).
    function test_Fork_RevertWhen_ABareChainRidesAnEnforcedOneInTheSameCall() public {
        Delegation memory enforced = _delegate(max, saulo.dm, collection, CAP, 105);
        Delegation memory bare =
            _sign(max.keyPk, _delegation(max.dm, saulo.dm, _hash(_link(max)), new Caveat[](0), 106));
        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        bytes[] memory ctxs = new bytes[](2);
        ctxs[0] = _context(_chain2(enforced, _link(max)), _args(quest));
        ctxs[1] = _context(_chain2(bare, _link(max)), _args(quest));
        bytes[] memory execs = new bytes[](2);
        execs[0] = exec;
        execs[1] = exec;
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationWithoutEnforcer.selector, max.dm));
        _redeemAs(saulo.dm, ctxs, execs);
    }

    /// H-1 (the reviewer's pass of the I-1 fix): `redeemDelegations` takes no reentrancy guard, so a
    /// caveat's hook can redeem a second chain while the first one's records live. A hook saulo
    /// signs on his voice redeems, inside max's relay of it, a bare delegation of max's delegation
    /// account over max's manager link, on another quest. The record of max's relay holds the
    /// relay's redeemer and vote (spec ADR 0169), so the bare chain finds none it matches, and the
    /// whole redemption reverts.
    function test_Fork_RevertWhen_AChainRedeemedInsideAnotherSpendsItsRecord() public {
        NestingEnforcerMock nester = new NestingEnforcerMock(MANAGER);
        Caveat[] memory cav = new Caveat[](2);
        cav[0] = _qve(saulo.wallet, collection, CAP);
        cav[1] = Caveat({enforcer: address(nester), terms: "", args: ""});
        Delegation memory voice = _sign(saulo.keyPk, _delegation(saulo.dm, max.dm, _hash(_link(saulo)), cav, 201));
        Delegation memory relay = _relay(max, voice, saulo.dm, collection, CAP, 202);
        Delegation memory bare =
            _sign(max.keyPk, _delegation(max.dm, address(nester), _hash(_link(max)), new Caveat[](0), 203));
        nester.arm(_context(_chain2(bare, _link(max)), _args(quest2)), _depositExec(max.wallet, quest2Triple, VOTE));
        bytes memory ctx = _context(_chain3(relay, voice, _link(saulo)), _args(quest));
        bytes memory exec = _depositExec(saulo.wallet, triple1, VOTE);
        uint256 budget = max.va.balance;
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationWithoutEnforcer.selector, max.dm));
        _redeemAs(saulo.dm, _asList(ctx), _asList(exec));
        assertEq(max.va.balance, budget, "max's voting account paid a vote");
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(relay), quest), "the relay is flagged");
    }

    /// H-1 with the hook on max's own relay, over a voice the app signs: the nested chain's vote is
    /// for max's wallet, the relay's for saulo's, so the record does not match (spec ADR 0169).
    function test_Fork_RevertWhen_AChainRedeemedInsideTheAccountsOwnRelaySpendsItsRecord() public {
        NestingEnforcerMock nester = new NestingEnforcerMock(MANAGER);
        Delegation memory voice = _delegate(saulo, max.dm, collection, CAP, 301);
        Caveat[] memory cav = new Caveat[](2);
        cav[0] = _qve(saulo.wallet, collection, CAP);
        cav[1] = Caveat({enforcer: address(nester), terms: "", args: ""});
        Delegation memory relay = _sign(max.keyPk, _delegation(max.dm, saulo.dm, _hash(voice), cav, 302));
        Delegation memory bare =
            _sign(max.keyPk, _delegation(max.dm, address(nester), _hash(_link(max)), new Caveat[](0), 303));
        nester.arm(_context(_chain2(bare, _link(max)), _args(quest2)), _depositExec(max.wallet, quest2Triple, VOTE));
        bytes memory ctx = _context(_chain3(relay, voice, _link(saulo)), _args(quest));
        bytes memory exec = _depositExec(saulo.wallet, triple1, VOTE);
        uint256 budget = max.va.balance;
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationWithoutEnforcer.selector, max.dm));
        _redeemAs(saulo.dm, _asList(ctx), _asList(exec));
        assertEq(max.va.balance, budget, "max's voting account paid a vote");
    }

    /// H-1, the vote repeated: max's voice goes to saulo, back to max and on to z, so the chain holds
    /// two enforced links of max's delegation account. Unarmed, it votes once. Armed, saulo's hook
    /// redeems a bare chain casting the very vote z casts: the record of max's relay to z holds z's
    /// delegation account as the redeemer, and the bare chain's redeemer is the hook (spec ADR 0169).
    function test_Fork_RevertWhen_AChainRedeemedInsideACycleRepeatsItsVote() public {
        NestingEnforcerMock nester = new NestingEnforcerMock(MANAGER);
        Delegation memory toSaulo = _delegate(max, saulo.dm, collection, CAP, 401);
        Caveat[] memory cav = new Caveat[](2);
        cav[0] = _qve(max.wallet, collection, CAP);
        cav[1] = Caveat({enforcer: address(nester), terms: "", args: ""});
        Delegation memory backToMax = _sign(saulo.keyPk, _delegation(saulo.dm, max.dm, _hash(toSaulo), cav, 402));
        Delegation memory toZ = _relay(max, backToMax, z.dm, collection, CAP, 403);
        Delegation memory bare =
            _sign(max.keyPk, _delegation(max.dm, address(nester), _hash(_link(max)), new Caveat[](0), 404));
        Delegation[] memory chain = new Delegation[](4);
        chain[0] = toZ;
        chain[1] = backToMax;
        chain[2] = toSaulo;
        chain[3] = _link(max);
        uint256 budget = max.va.balance;

        _redeemAs(z.dm, _asList(_context(chain, _args(quest2))), _asList(_depositExec(max.wallet, quest2Triple, VOTE)));
        assertEq(max.va.balance, budget - VOTE, "the cycle's chain did not vote once");

        bytes memory exec = _depositExec(max.wallet, triple1, VOTE);
        nester.arm(_context(_chain2(bare, _link(max)), _args(quest)), exec);
        bytes memory ctx = _context(chain, _args(quest));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationWithoutEnforcer.selector, max.dm));
        _redeemAs(z.dm, _asList(ctx), _asList(exec));
        assertEq(max.va.balance, budget - VOTE, "max's voting account paid the repeated vote");
    }
}
