// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {ModeLib, ModeCode} from "@erc7579/lib/ModeLib.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {IEntryPoint} from "@account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "@account-abstraction/interfaces/PackedUserOperation.sol";

import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {Delegation, Caveat} from "@delegation-framework/utils/Types.sol";
import {HybridDeleGator} from "@delegation-framework/HybridDeleGator.sol";
import {DeleGatorCore} from "@delegation-framework/DeleGatorCore.sol";
import {DelegationManager} from "@delegation-framework/DelegationManager.sol";

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";
import {EnforcerProxy} from "../utils/EnforcerProxy.sol";
import {QuestVoteEnforcerV2Mock} from "../mocks/QuestVoteEnforcerV2Mock.sol";

/// @notice Minimal view of the framework's TimestampEnforcer, to check the deployed contract.
interface ITimestampEnforcer {
    function getTermsInfo(bytes calldata terms) external pure returns (uint128 after_, uint128 before_);
}

/// @notice Fork suite on Intuition testnet 13579: the real MultiVault 0x2Ece, the real
///         DelegationManager v1.3.0, HybridDeleGator voting accounts and the standard
///         TimestampEnforcer, every Quest delegation carrying `QuestVoteEnforcer` behind its proxy
///         and a `TimelockController` at the 7 days the Safe raises it to (spec ADRs 0003, 0004,
///         0005, 0008, 0110, 0132). Runs only when `INTUITION_TESTNET_RPC` is set, against a local
///         `anvil --fork-url https://testnet.rpc.intuition.systems/http`; skipped otherwise.
///         Nothing is broadcast: the state lives in Foundry's fork of the anvil node.
contract QuestVoteEnforcerForkTest is Test {
    // The indexed testnet MultiVault (spec ADR 0003). Costs and the curve id are read on chain.
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    // Delegation Framework v1.3.0 canonical addresses (documents/Deployments.md of the framework);
    // code presence checked in setUp.
    IDelegationManager internal constant MANAGER = IDelegationManager(0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3);
    address internal constant HYBRID_IMPL = 0x48dBe696A4D990079e039489bA2053B36E8FFEC4;
    IEntryPoint internal constant ENTRY_POINT = IEntryPoint(0x0000000071727De22E5E9d8BAf0edAc6f37da032);
    // TimestampEnforcer v1.3.0 (Deployments.md); `cast code` on 13579 shows code and
    // `getTermsInfo` decodes as the framework's, 2026-12-06.
    address internal constant TIMESTAMP_ENFORCER = 0x1046bb45C8d673d4ea75321280DB34899413c069;

    bytes32 internal constant ROOT_AUTHORITY = bytes32(type(uint256).max);

    // The app's ontology atoms on 13579 (spec ADR 0008); setUp checks each against its data.
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    string internal constant COLLECTION_DATA = "ipfs://bafkreiatla64qyodt7o2ytaq6zmzq63nt7hs4kd5cenqsjzxdhvxqtzgqy";
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    string internal constant BEST_OF_DATA = "ipfs://bafkreifwfwm2kt5x7ov5w7udfld2g43abxthpypjfwzhwweiuhnve6eqkm";
    bytes32 internal constant STARTS_ON = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    string internal constant STARTS_ON_DATA = "ipfs://bafkreigtwdjihhvhoebrtygizsm5exygk3uue74l5jrp6vponnvl54d36q";
    bytes32 internal constant ENDS_ON = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;
    string internal constant ENDS_ON_DATA = "ipfs://bafkreid6m2lliwie655g756ea67r4jmslg3wdjuvrwftvdwgjgb6y2yiny";

    // The Timelock's delay once the Safe raised it (spec ADR 0132); the deploy script starts at 0.
    uint256 internal constant UPGRADE_DELAY = 7 days;
    // The offsets of every chain (spec ADR 0008).
    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    uint256 internal constant CAP = 1 ether;
    uint256 internal constant VOTE = 0.1 ether;
    uint256 internal constant NO_CAP = type(uint256).max;
    /// A non-default curve registered on 13579: the registry's `curveAddresses(2)` has code (read
    /// 2026-12-22, `count() == 3`).
    uint256 internal constant OTHER_CURVE = 2;

    QuestVoteEnforcer internal enforcer;
    TimelockController internal timelock;
    uint256 internal curveId;
    uint256 internal start;
    uint256 internal end;

    // Test-only fixture atoms (fork state only); never deployment values. Testnet has no DAO
    // triple, so the fork creates one, nor an `is subdomain of` or `is domain of` atom until the
    // graph script creates them (spec ADRs 0134, 0154).
    bytes32 internal dao;
    bytes32 internal subdomainOf;
    bytes32 internal isDomainOf;
    bytes32 internal quest;
    bytes32 internal quest2;
    bytes32 internal entry1;
    bytes32 internal entry2;
    bytes32 internal triple1;
    bytes32 internal triple2;
    bytes32 internal quest2Triple;

    address internal safe;
    address internal admin;
    address internal walletA;
    uint256 internal pkA;
    address internal walletB;
    uint256 internal pkB;
    address internal walletC;
    uint256 internal pkC;
    address internal vaA;
    address internal vaB;
    address internal vaC;

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 forkBlock = vm.envOr("INTUITION_FORK_BLOCK", uint256(0));
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);

        assertEq(block.chainid, 13579, "not the Intuition testnet");
        assertGt(address(MANAGER).code.length, 0, "DelegationManager missing");
        assertGt(HYBRID_IMPL.code.length, 0, "HybridDeleGator missing");
        assertGt(address(ENTRY_POINT).code.length, 0, "EntryPoint missing");
        assertGt(TIMESTAMP_ENFORCER.code.length, 0, "TimestampEnforcer missing");
        (uint128 a, uint128 b) = ITimestampEnforcer(TIMESTAMP_ENFORCER).getTermsInfo(abi.encodePacked(uint128(5), uint128(9)));
        assertEq(a, 5, "not a TimestampEnforcer");
        assertEq(b, 9, "not a TimestampEnforcer");
        (, curveId) = VAULT.getBondingCurveConfig();
        assertTrue(curveId != OTHER_CURVE, "curve 2 is the default");

        address fixtures = makeAddr("fixtureCreator");
        vm.deal(fixtures, 100 ether);

        // The pinned ids are the app's atoms, and they exist (spec ADR 0008).
        assertEq(VAULT.calculateAtomId(bytes(COLLECTION_DATA)), COLLECTION, "collection id drift");
        assertEq(VAULT.calculateAtomId(bytes(BEST_OF_DATA)), BEST_OF, "best of id drift");
        assertEq(VAULT.calculateAtomId(bytes(STARTS_ON_DATA)), STARTS_ON, "starts_on id drift");
        assertEq(VAULT.calculateAtomId(bytes(ENDS_ON_DATA)), ENDS_ON, "ends_on id drift");
        assertTrue(VAULT.isAtom(COLLECTION) && VAULT.isAtom(BEST_OF) && VAULT.isAtom(STARTS_ON) && VAULT.isAtom(ENDS_ON));

        dao = _triple(
            fixtures,
            _atom(fixtures, "quest-vote-enforcer-fork-fixture: DAO"),
            _atom(fixtures, "quest-vote-enforcer-fork-fixture: of"),
            _atom(fixtures, "quest-vote-enforcer-fork-fixture: intuition.box")
        );
        subdomainOf = _atom(fixtures, "quest-vote-enforcer-fork-fixture: is subdomain of");
        isDomainOf = _atom(fixtures, "quest-vote-enforcer-fork-fixture: is domain of");

        // The enforcer as the deploy script builds it on testnet, with the Timelock at the 7 days
        // the Safe raises it to (spec ADR 0132): the Safe proposes and executes through it, is the
        // pauser and keeps the admin list (spec ADR 0133); account 1 is a listed admin.
        safe = makeAddr("safe");
        admin = makeAddr("questAdmin1");
        address[] memory admins = new address[](1);
        admins[0] = admin;
        address[] memory safes = new address[](1);
        safes[0] = safe;
        timelock = new TimelockController(UPGRADE_DELAY, safes, safes, address(0));
        enforcer = EnforcerProxy.deploy(
            new QuestVoteEnforcer(),
            QuestVoteEnforcer.Config({
                multiVault: VAULT,
                delegationManager: MANAGER,
                daoId: dao,
                collectionId: COLLECTION,
                bestOfId: BEST_OF,
                subdomainOfId: subdomainOf,
                startsOnId: STARTS_ON,
                endsOnId: ENDS_ON,
                delegateOpens: OPENS,
                delegateCloses: CLOSES
            }),
            safe,
            address(timelock),
            safe,
            admins
        );
        vm.label(address(enforcer), "QuestVoteEnforcerProxy");
        // The Timelock sets the tree's top predicate once the proxy is deployed (spec ADR 0154); the
        // fork calls as the Timelock rather than wait its delay.
        vm.prank(address(timelock));
        enforcer.initializeDomainTree(isDomainOf);
        vm.deal(admin, 10 ether);

        // Two quests of the collection, each a proposal an admin scheduled (spec ADR 0134), hanging
        // from the DAO by links the admin holds (spec ADRs 0150, 0154); two entries on `quest`,
        // one on `quest2`.
        quest = _atom(fixtures, "quest-vote-enforcer-fork-fixture: quest");
        quest2 = _atom(fixtures, "quest-vote-enforcer-fork-fixture: quest 2");
        entry1 = _atom(fixtures, "quest-vote-enforcer-fork-fixture: entry 1");
        entry2 = _atom(fixtures, "quest-vote-enforcer-fork-fixture: entry 2");
        _triple(fixtures, quest, BEST_OF, COLLECTION);
        _triple(fixtures, quest2, BEST_OF, COLLECTION);
        _linkBy(admin, COLLECTION, isDomainOf, dao);
        _linkBy(admin, quest, subdomainOf, COLLECTION);
        _linkBy(admin, quest2, subdomainOf, COLLECTION);
        triple1 = _triple(fixtures, entry1, BEST_OF, quest);
        triple2 = _triple(fixtures, entry2, BEST_OF, quest);
        quest2Triple = _triple(fixtures, entry1, BEST_OF, quest2);

        // A quest that started 3 days ago and ends in 2 days, scheduled by the admin as timestamp
        // atoms (ADR 0002): its delegation window is open from now for a day, with no time travel.
        start = block.timestamp - 3 days;
        end = block.timestamp + 2 days;
        _scheduleBy(admin, quest, start, end);
        _scheduleBy(admin, quest2, start, end);

        // Voting accounts (spec ADR 0003): owned by the wallet, funded, approved with BOTH.
        (walletA, pkA) = makeAddrAndKey("walletA");
        (walletB, pkB) = makeAddrAndKey("walletB");
        (walletC, pkC) = makeAddrAndKey("walletC");
        vaA = _votingAccount(walletA);
        vaB = _votingAccount(walletB);
        vaC = _votingAccount(walletC);
    }

    ////////////////////////////// Fixture helpers //////////////////////////////

    function _atom(address creator, string memory data) internal returns (bytes32 id) {
        id = VAULT.calculateAtomId(bytes(data));
        if (VAULT.isTermCreated(id)) return id;
        uint256 cost = VAULT.getAtomCost();
        bytes[] memory datas = new bytes[](1);
        datas[0] = bytes(data);
        uint256[] memory assets = new uint256[](1);
        assets[0] = cost;
        vm.prank(creator);
        VAULT.createAtoms{value: cost}(datas, assets);
    }

    function _triple(address creator, bytes32 s, bytes32 p, bytes32 o) internal returns (bytes32 id) {
        id = VAULT.calculateTripleId(s, p, o);
        if (VAULT.isTermCreated(id)) return id;
        uint256 cost = VAULT.getTripleCost();
        bytes32[] memory ss = new bytes32[](1);
        bytes32[] memory ps = new bytes32[](1);
        bytes32[] memory os = new bytes32[](1);
        uint256[] memory assets = new uint256[](1);
        ss[0] = s;
        ps[0] = p;
        os[0] = o;
        assets[0] = cost;
        vm.prank(creator);
        VAULT.createTriples{value: cost}(ss, ps, os, assets);
    }

    /// `(questId, predicate, "<timestamp>")` created by `holder`, then a FOR deposit by `holder`.
    function _dateBy(address holder, bytes32 questId, bytes32 predicate, uint256 timestamp)
        internal
        returns (bytes32 triple)
    {
        vm.deal(holder, holder.balance + 1 ether);
        bytes32 atom = _atom(holder, vm.toString(timestamp));
        triple = _triple(holder, questId, predicate, atom);
        vm.prank(holder);
        VAULT.deposit{value: 0.01 ether}(holder, triple, curveId, 0);
    }

    function _scheduleBy(address holder, bytes32 questId, uint256 s, uint256 e) internal {
        _dateBy(holder, questId, STARTS_ON, s);
        _dateBy(holder, questId, ENDS_ON, e);
    }

    /// `(child, predicate, parent)` created by `holder` if missing, then a FOR deposit by `holder`:
    /// a link of the tree counts only while a listed admin holds it (spec ADR 0150).
    function _linkBy(address holder, bytes32 child, bytes32 predicate, bytes32 parent) internal returns (bytes32 link) {
        vm.deal(holder, holder.balance + 1 ether);
        link = _triple(holder, child, predicate, parent);
        vm.prank(holder);
        VAULT.deposit{value: 0.01 ether}(holder, link, curveId, 0);
    }

    function _votingAccount(address owner) internal returns (address account) {
        account = address(
            new ERC1967Proxy(
                HYBRID_IMPL,
                abi.encodeWithSelector(
                    HybridDeleGator.initialize.selector, owner, new string[](0), new uint256[](0), new uint256[](0)
                )
            )
        );
        vm.deal(account, 5 ether);
        vm.deal(owner, 1 ether);
        vm.prank(owner);
        VAULT.approve(account, 3); // BOTH
    }

    ////////////////////////////// Delegations //////////////////////////////

    function _qve(address owner, bytes32 domainId, uint256 cap) internal view returns (Caveat memory) {
        return Caveat({enforcer: address(enforcer), terms: abi.encode(owner, domainId, cap), args: ""});
    }

    function _only(Caveat memory c) internal pure returns (Caveat[] memory list) {
        list = new Caveat[](1);
        list[0] = c;
    }

    function _sign(uint256 pk, Delegation memory d) internal view returns (Delegation memory) {
        bytes32 digest = MessageHashUtils.toTypedDataHash(MANAGER.getDomainHash(), MANAGER.getDelegationHash(d));
        (uint8 v, bytes32 r, bytes32 s_) = vm.sign(pk, digest);
        d.signature = abi.encodePacked(r, s_, v);
        return d;
    }

    function _delegation(address delegator, address delegate, bytes32 authority, Caveat[] memory caveats, uint256 salt)
        internal
        pure
        returns (Delegation memory)
    {
        return Delegation({
            delegate: delegate, delegator: delegator, authority: authority, caveats: caveats, salt: salt, signature: ""
        });
    }

    /// A delegation from the voting account to its own wallet, no cap: once the owner's path (spec
    /// ADR 0003, retired by ADR 0012), now delegated like any other when the wallet redeems it
    /// (ADR 0129).
    function _self(address va, address wallet, uint256 pk) internal view returns (Delegation memory) {
        return _sign(pk, _delegation(va, wallet, ROOT_AUTHORITY, _only(_qve(wallet, COLLECTION, NO_CAP)), 1));
    }

    /// A's voice to B's wallet, every quest, 1 TRUST per quest.
    function _aToB() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletB, ROOT_AUTHORITY, _only(_qve(walletA, COLLECTION, CAP)), 2));
    }

    /// A's voice to C's wallet, `quest` only.
    function _aToCQuestOnly() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletC, ROOT_AUTHORITY, _only(_qve(walletA, quest, CAP)), 3));
    }

    /// B's voice to C's wallet, every quest.
    function _bToC() internal view returns (Delegation memory) {
        return _sign(pkB, _delegation(vaB, walletC, ROOT_AUTHORITY, _only(_qve(walletB, COLLECTION, CAP)), 2));
    }

    /// Relay: B's wallet passes A's voice to C's wallet, narrowed to `quest` and 0.2 TRUST (ADR 0004).
    function _relayBToCForA() internal view returns (Delegation memory) {
        return _sign(
            pkB, _delegation(walletB, walletC, MANAGER.getDelegationHash(_aToB()), _only(_qve(walletA, quest, 0.2 ether)), 4)
        );
    }

    /// A's voice to B's wallet at the DAO level (spec ADR 0112), 1 TRUST per quest.
    function _aToBDao() internal view returns (Delegation memory) {
        return _sign(pkA, _delegation(vaA, walletB, ROOT_AUTHORITY, _only(_qve(walletA, dao, CAP)), 5));
    }

    /// Relay: B's wallet passes A's DAO-level voice to C's wallet, at `domainId`.
    function _relayBToCForADao(bytes32 domainId) internal view returns (Delegation memory) {
        return _sign(
            pkB, _delegation(walletB, walletC, MANAGER.getDelegationHash(_aToBDao()), _only(_qve(walletA, domainId, CAP)), 6)
        );
    }

    function _chain1(Delegation memory a) internal pure returns (Delegation[] memory c) {
        c = new Delegation[](1);
        c[0] = a;
    }

    function _chain2(Delegation memory leaf, Delegation memory root) internal pure returns (Delegation[] memory c) {
        c = new Delegation[](2);
        c[0] = leaf;
        c[1] = root;
    }

    ////////////////////////////// Args and executions //////////////////////////////

    /// The args of a vote on `entry` of `questId`, scheduled `start .. end` by the admin, on the
    /// path from a quest up to the DAO through the quests, both of whose links the admin holds
    /// (spec ADR 0154). No external call, so a test may build them after `expectRevert`.
    function _argsOf(bytes32 questId, bytes32 entry) internal view returns (QuestVoteEnforcer.Args memory a) {
        a.sessionId = questId;
        a.entryIds = new bytes32[](1);
        a.entryIds[0] = entry;
        a.startsOn = QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(start)), admin: admin});
        a.endsOn = QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(end)), admin: admin});
        a.path = _two(COLLECTION, dao);
        a.hopAdmins = new address[](2);
        a.hopAdmins[0] = admin;
        a.hopAdmins[1] = admin;
    }

    function _args(bytes32 questId, bytes32 entry) internal view returns (bytes memory) {
        return abi.encode(_argsOf(questId, entry));
    }

    function _two(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory list) {
        list = new bytes32[](2);
        list[0] = a;
        list[1] = b;
    }

    function _three(bytes32 a, bytes32 b, bytes32 c) internal pure returns (bytes32[] memory list) {
        list = new bytes32[](3);
        list[0] = a;
        list[1] = b;
        list[2] = c;
    }

    function _adminsOf(address a, address b, address c) internal pure returns (address[] memory list) {
        list = new address[](3);
        list[0] = a;
        list[1] = b;
        list[2] = c;
    }

    /// Attaches `args` to every QuestVoteEnforcer caveat of the chain (args are outside the signed hash).
    function _context(Delegation[] memory chain, bytes memory args) internal view returns (bytes memory) {
        for (uint256 i; i < chain.length; ++i) {
            for (uint256 j; j < chain[i].caveats.length; ++j) {
                if (chain[i].caveats[j].enforcer == address(enforcer)) chain[i].caveats[j].args = args;
            }
        }
        return abi.encode(chain);
    }

    function _depositExec(address receiver, bytes32 termId, uint256 amount) internal view returns (bytes memory) {
        return abi.encodePacked(address(VAULT), amount, abi.encodeCall(IMultiVault.deposit, (receiver, termId, curveId, 0)));
    }

    function _redeemExec(address receiver, bytes32 termId, uint256 shares) internal view returns (bytes memory) {
        return abi.encodePacked(
            address(VAULT), uint256(0), abi.encodeCall(IMultiVault.redeem, (receiver, termId, curveId, shares, 0))
        );
    }

    /// One `redeemDelegations` with one chain on `quest`/`entry`, sent by `redeemer`.
    function _redeem(address redeemer, Delegation[] memory chain, bytes32 questId, bytes32 entry, bytes memory exec)
        internal
    {
        _redeemMany(redeemer, _asList(_context(chain, _args(questId, entry))), _asList(exec));
    }

    function _redeemMany(address redeemer, bytes[] memory contexts, bytes[] memory executions) internal {
        ModeCode[] memory modes = new ModeCode[](contexts.length);
        for (uint256 i; i < modes.length; ++i) {
            modes[i] = ModeLib.encodeSimpleSingle();
        }
        vm.prank(redeemer);
        MANAGER.redeemDelegations(contexts, modes, executions);
    }

    function _asList(bytes memory item) internal pure returns (bytes[] memory list) {
        list = new bytes[](1);
        list[0] = item;
    }

    /// Native revocation with no bundler: the wallet submits its voting account's user operation
    /// calling `disableDelegation` to the EntryPoint itself.
    function _revoke(address votingAccount, uint256 ownerPk, address owner, Delegation memory d) internal {
        PackedUserOperation memory op = PackedUserOperation({
            sender: votingAccount,
            nonce: HybridDeleGator(payable(votingAccount)).getNonce(),
            initCode: "",
            callData: abi.encodeWithSelector(DeleGatorCore.disableDelegation.selector, d),
            accountGasLimits: bytes32((uint256(300_000) << 128) | uint256(300_000)),
            preVerificationGas: 60_000,
            gasFees: bytes32((uint256(1 gwei) << 128) | uint256(1 gwei)),
            paymasterAndData: "",
            signature: ""
        });
        bytes32 digest = HybridDeleGator(payable(votingAccount)).getPackedUserOperationTypedDataHash(op);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        op.signature = abi.encodePacked(r, s, v);
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(owner, owner);
        ENTRY_POINT.handleOps(ops, payable(owner));
        assertTrue(MANAGER.disabledDelegations(MANAGER.getDelegationHash(d)), "revocation did not land");
    }

    function _toWindow() internal {
        vm.warp(start + OPENS);
    }

    function _hash(Delegation memory d) internal pure returns (bytes32) {
        return MANAGER.getDelegationHash(d);
    }

    ////////////////////////////// Sanity //////////////////////////////

    /// The real vault's `getVaultType` on an unknown id reverts with the selector the mock mirrors.
    function test_Fork_VaultGetVaultTypeRevertsOnAnUnknownId() public {
        bytes32 unknown = keccak256("never created");
        vm.expectRevert(abi.encodeWithSelector(bytes4(0xbdd4a699), unknown));
        VAULT.getVaultType(unknown);
    }

    function test_Fork_Setup() public view {
        assertEq(address(enforcer.MULTI_VAULT()), address(VAULT));
        assertEq(enforcer.owner(), safe, "the Safe does not keep the admin list");
        assertTrue(enforcer.isAdmin(admin));
        assertEq(HybridDeleGator(payable(vaA)).owner(), walletA);
        bytes32 startTriple = VAULT.calculateTripleId(quest, STARTS_ON, VAULT.calculateAtomId(bytes(vm.toString(start))));
        assertEq(VAULT.getVaultType(startTriple), 1);
        assertGt(VAULT.getShares(admin, startTriple, curveId), 0);
        assertEq(enforcer.IS_DOMAIN_OF_ID(), isDomainOf, "the tree's top predicate is not set");
        assertGt(VAULT.getShares(admin, VAULT.calculateTripleId(COLLECTION, isDomainOf, dao), curveId), 0);
    }

    ////////////////////////////// The wallet as redeemer: delegated (ADR 0129) //////////////////////////////

    /// Inside the window the wallet votes through a delegation from its voting account as a
    /// delegate would: the shares land on the wallet, the voting account pays, the use is recorded
    /// with the wallet as redeemer, and a second vote on the quest is refused.
    function test_Fork_Wallet_VotesInTheWindowAndUsesTheDelegation() public {
        _toWindow();
        uint256 accountBefore = vaA.balance;
        Delegation memory self = _self(vaA, walletA, pkA);
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(self), quest, walletA, walletA);
        _redeem(walletA, _chain1(self), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the wallet");
        assertEq(VAULT.getShares(vaA, triple1, curveId), 0, "shares on the voting account");
        assertEq(accountBefore - vaA.balance, VOTE, "TRUST not paid by the voting account");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(self), quest), "use not recorded");

        Delegation[] memory chain = _chain1(self);
        bytes memory again = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(self), quest));
        _redeem(walletA, chain, quest, entry2, again);
    }

    /// In the last 24 h, when delegates may not vote, the wallet may not through the enforcer
    /// either; it votes from the wallet directly (ADR 0012), which the enforcer never sees.
    function test_Fork_RevertWhen_TheWalletRedeemsAfterTheClosing() public {
        vm.warp(end - CLOSES + 1);
        uint256 accountBefore = vaA.balance;
        Delegation[] memory chain = _chain1(_self(vaA, walletA, pkA));
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, start, end, end - CLOSES + 1)
        );
        _redeem(walletA, chain, quest, entry1, exec);
        assertEq(vaA.balance, accountBefore, "the voting account paid");

        vm.prank(walletA);
        VAULT.deposit{value: VOTE}(walletA, triple1, curveId, 0);
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "the direct vote did not land");
    }

    /// The wallet cannot redeem through the enforcer, even with a voting account approved for
    /// both deposits and redemptions; it withdraws from the vault directly.
    function test_Fork_RevertWhen_TheWalletRedeemsThroughTheEnforcer() public {
        vm.prank(walletA);
        VAULT.deposit{value: VOTE}(walletA, triple1, curveId, 0);
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        Delegation[] memory chain = _chain1(_self(vaA, walletA, pkA));
        bytes memory exec = _redeemExec(walletA, triple1, shares);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, walletA, walletA));
        _redeem(walletA, chain, quest, entry1, exec);
        assertEq(VAULT.getShares(walletA, triple1, curveId), shares, "shares moved");

        uint256 walletBefore = walletA.balance;
        vm.prank(walletA);
        VAULT.redeem(walletA, triple1, curveId, shares, 0);
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0);
        assertGt(walletA.balance, walletBefore, "TRUST not back on the wallet");
    }

    /// The owner withdraws what a delegate placed, from the wallet directly (ADR 0004: the owner
    /// keeps the last word).
    function test_Fork_Wallet_WithdrawsWhatADelegatePlaced() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        assertGt(shares, 0, "the delegate's vote did not land");
        vm.prank(walletA);
        VAULT.redeem(walletA, triple1, curveId, shares, 0);
        assertEq(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    ////////////////////////////// Delegations: domain = collection, domain = quest //////////////////////////////

    function test_Fork_CollectionDelegation_DelegateVotesInTheWindow() public {
        _toWindow();
        Delegation memory d = _aToB();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(d), quest, walletA, walletB);
        _redeem(walletB, _chain1(d), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the owner's wallet");
        assertEq(VAULT.getShares(walletB, triple1, curveId), 0, "shares on the delegate");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(d), quest));
    }

    /// The same collection delegation is usable once on each quest.
    function test_Fork_CollectionDelegation_VotesOnceOnEachQuest() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        _redeem(walletB, _chain1(_aToB()), quest2, entry1, _depositExec(walletA, quest2Triple, VOTE));
        assertGt(VAULT.getShares(walletA, quest2Triple, curveId), 0);
    }

    function test_Fork_QuestDelegation_DelegateVotesOnItsQuest() public {
        _toWindow();
        _redeem(walletC, _chain1(_aToCQuestOnly()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    function test_Fork_RevertWhen_QuestDelegationVotesOnAnotherQuest() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToCQuestOnly());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    /// The domain escape (ADRs 0031, 0154): the delegate creates `(quest2, best of, quest)` and
    /// `(quest2, is subdomain of, quest)` on the real vault and holds the second; its quest-scoped
    /// voice still cannot vote on quest2. Quest is on no path up from quest2 that a listed admin
    /// holds: off the quests' path, then the delegate's own link, named as its own or the admin's.
    function test_Fork_RevertWhen_QuestDelegationLinksAnotherQuest() public {
        _toWindow();
        vm.deal(walletC, walletC.balance + 1 ether);
        _triple(walletC, quest2, BEST_OF, quest);
        bytes32 escape = _linkBy(walletC, quest2, subdomainOf, quest);
        Delegation[] memory chain = _chain1(_aToCQuestOnly());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _redeem(walletC, chain, quest2, entry1, exec);

        QuestVoteEnforcer.Args memory a = _argsOf(quest2, entry1);
        a.path = _three(quest, COLLECTION, dao);
        a.hopAdmins = _adminsOf(walletC, admin, admin);
        bytes memory context = _context(_chain1(_aToCQuestOnly()), abi.encode(a));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, walletC));
        _redeemMany(walletC, _asList(context), _asList(exec));

        a.hopAdmins[0] = admin;
        context = _context(_chain1(_aToCQuestOnly()), abi.encode(a));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, escape, admin));
        _redeemMany(walletC, _asList(context), _asList(exec));
    }

    /// The same escape through a relay narrowed to one quest.
    function test_Fork_RevertWhen_RelayLinksAnotherQuestUnderItsNarrowedDomain() public {
        _toWindow();
        vm.deal(walletC, walletC.balance + 1 ether);
        _triple(walletC, quest2, BEST_OF, quest);
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    ////////////////////////////// The DAO level (ADR 0112) //////////////////////////////

    /// A DAO delegation votes once on each quest of the collection, on the real vault and manager.
    function test_Fork_DaoDelegation_VotesOnceOnEachQuest() public {
        _toWindow();
        Delegation memory d = _aToBDao();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(d), quest, walletA, walletB);
        _redeem(walletB, _chain1(d), quest, entry1, _depositExec(walletA, triple1, VOTE));
        _redeem(walletB, _chain1(d), quest2, entry1, _depositExec(walletA, quest2Triple, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the owner's wallet");
        assertGt(VAULT.getShares(walletA, quest2Triple, curveId), 0, "shares not on the owner's wallet");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(d), quest));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(d), quest2));
    }

    function test_Fork_RevertWhen_DaoDelegationVotesTwiceOnAQuest() public {
        _toWindow();
        Delegation memory d = _aToBDao();
        _redeem(walletB, _chain1(d), quest, entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain1(d);
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(d), quest));
        _redeem(walletB, chain, quest, entry2, exec);
    }

    /// The DAO level covers only what hangs from it (spec ADR 0154): a quest no link files under
    /// the quests is not under the DAO.
    function test_Fork_RevertWhen_DaoDelegationVotesOnAQuestOutsideTheCollection() public {
        _toWindow();
        address fixtures = makeAddr("fixtureCreator");
        bytes32 outside = _atom(fixtures, "quest-vote-enforcer-fork-fixture: quest outside the collection");
        bytes32 term = _triple(fixtures, entry1, BEST_OF, outside);
        Delegation[] memory chain = _chain1(_aToBDao());
        bytes memory exec = _depositExec(walletA, term, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, outside, subdomainOf, COLLECTION)
        );
        _redeem(walletB, chain, outside, entry1, exec);
    }

    /// A proposal is not one of the quests until an admin files it under them (spec ADRs 0134,
    /// 0150): with `(quest, best of, collection)` and an admin's schedule alone the vote is
    /// refused; `(quest, is subdomain of, collection)` created by anyone is not enough either; once
    /// the admin holds it, the same chain votes.
    function test_Fork_AProposalVotesOnlyOnceAnAdminFilesItUnderTheQuests() public {
        _toWindow();
        address fixtures = makeAddr("fixtureCreator");
        bytes32 proposal = _atom(fixtures, "quest-vote-enforcer-fork-fixture: proposal");
        _triple(fixtures, proposal, BEST_OF, COLLECTION);
        _scheduleBy(admin, proposal, start, end);
        bytes32 term = _triple(fixtures, entry1, BEST_OF, proposal);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, term, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.LinkMissing.selector, proposal, subdomainOf, COLLECTION)
        );
        _redeem(walletB, chain, proposal, entry1, exec);

        bytes32 link = _triple(fixtures, proposal, subdomainOf, COLLECTION);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, link, admin));
        _redeem(walletB, chain, proposal, entry1, exec);

        _linkBy(admin, proposal, subdomainOf, COLLECTION);
        uint256 before = VAULT.getShares(walletA, term, curveId);
        _redeem(walletB, chain, proposal, entry1, exec);
        assertGt(VAULT.getShares(walletA, term, curveId), before, "the scheduled quest did not vote");
    }

    /// A relay narrows the DAO level to the collection: still every quest.
    function test_Fork_DaoRelay_NarrowedToTheCollectionVotesOnEveryQuest() public {
        _toWindow();
        Delegation[] memory chain = _chain2(_relayBToCForADao(COLLECTION), _aToBDao());
        _redeem(walletC, chain, quest2, entry1, _depositExec(walletA, quest2Triple, VOTE));
        assertGt(VAULT.getShares(walletA, quest2Triple, curveId), 0);
    }

    /// A relay narrows the DAO level to one quest: that quest only.
    function test_Fork_DaoRelay_NarrowedToOneQuestVotesOnItOnly() public {
        _toWindow();
        _redeem(walletC, _chain2(_relayBToCForADao(quest), _aToBDao()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
        Delegation[] memory chain = _chain2(_relayBToCForADao(quest), _aToBDao());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    /// A relay that names the DAO under a one-quest delegation widens nothing: the parent's own
    /// caveat still refuses every other quest.
    function test_Fork_RevertWhen_RelayWidensAQuestDelegationToTheDao() public {
        _toWindow();
        Delegation memory root = _aToCQuestOnly();
        Delegation memory relay =
            _sign(pkC, _delegation(walletC, walletB, _hash(root), _only(_qve(walletA, dao, CAP)), 7));
        Delegation[] memory chain = _chain2(relay, root);
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _redeem(walletB, chain, quest2, entry1, exec);
    }

    /// A triple anyone can create that links the collection to the DAO is no level (ADR 0112).
    function test_Fork_RevertWhen_DomainIsAUserTripleLinkingTheCollectionToTheDao() public {
        _toWindow();
        vm.deal(walletB, walletB.balance + 1 ether);
        bytes32 link = _triple(walletB, COLLECTION, VAULT.calculateAtomId("quest-vote-enforcer-fork-fixture: of"), dao);
        Delegation memory d =
            _sign(pkA, _delegation(vaA, walletB, ROOT_AUTHORITY, _only(_qve(walletA, link, CAP)), 8));
        Delegation[] memory chain = _chain1(d);
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, link));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    ////////////////////////////// A domain added after the deployment (ADRs 0150, 0154) //////////////////////////////

    /// An admin adds a domain beside the quests once the enforcer is deployed, on the real vault:
    /// the domain under the DAO, a scheduled domain under it with the admin's dates, and an entry.
    /// A DAO delegation signed before votes there by the quests' rules, once; a delegation on the
    /// quests is refused there.
    function test_Fork_ADomainAddedAfterTheDeploymentVotesByTheSameRules() public {
        address fixtures = makeAddr("fixtureCreator");
        bytes32 domain = _atom(fixtures, "quest-vote-enforcer-fork-fixture: a domain beside the quests");
        bytes32 session = _atom(fixtures, "quest-vote-enforcer-fork-fixture: a scheduled domain under it");
        Delegation memory daoVoice = _aToBDao();
        _linkBy(admin, domain, isDomainOf, dao);
        _linkBy(admin, session, subdomainOf, domain);
        _scheduleBy(admin, session, start, end);
        bytes32 term = _triple(fixtures, entry1, BEST_OF, session);
        _toWindow();

        QuestVoteEnforcer.Args memory a = _argsOf(session, entry1);
        a.path = _two(domain, dao);
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(daoVoice), session, walletA, walletB);
        _redeemMany(walletB, _asList(_context(_chain1(daoVoice), abi.encode(a))), _asList(_depositExec(walletA, term, VOTE)));
        assertGt(VAULT.getShares(walletA, term, curveId), 0, "the vote in the new domain did not land");

        bytes memory again = _context(_chain1(_aToBDao()), abi.encode(a));
        bytes memory exec = _depositExec(walletA, term, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(daoVoice), session));
        _redeemMany(walletB, _asList(again), _asList(exec));

        bytes memory onTheQuests = _context(_chain1(_aToB()), abi.encode(a));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, COLLECTION));
        _redeemMany(walletB, _asList(onTheQuests), _asList(exec));
    }

    ////////////////////////////// Upgrade and pause (ADR 0110) //////////////////////////////

    /// The Safe queues an upgrade on the Timelock, waits its delay and executes it.
    function _upgradeThroughTheTimelock(address newImplementation) internal {
        bytes memory data = abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (newImplementation, ""));
        vm.prank(safe);
        timelock.schedule(address(enforcer), 0, data, bytes32(0), bytes32(0), UPGRADE_DELAY);
        bytes32 id = timelock.hashOperation(address(enforcer), 0, data, bytes32(0), bytes32(0));
        vm.warp(block.timestamp + UPGRADE_DELAY - 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                TimelockController.TimelockUnexpectedOperationState.selector,
                id,
                bytes32(2 ** uint256(TimelockController.OperationState.Ready))
            )
        );
        vm.prank(safe);
        timelock.execute(address(enforcer), 0, data, bytes32(0), bytes32(0));
        vm.warp(block.timestamp + 1);
        vm.prank(safe);
        timelock.execute(address(enforcer), 0, data, bytes32(0), bytes32(0));
        address current = address(uint160(uint256(vm.load(address(enforcer), ERC1967Utils.IMPLEMENTATION_SLOT))));
        assertEq(current, newImplementation, "upgrade did not land");
    }

    /// The end-to-end check of ADR 0110 on the real DelegationManager: delegations signed before
    /// an upgrade, one used before it, then the upgrade through the 7-day Timelock, on a quest
    /// whose window stays open across the delay. The used one stays used; the unused one votes.
    function test_Fork_Upgrade_ADelegationSignedBeforeVotesAfter() public {
        address fixtures = makeAddr("fixtureCreator");
        bytes32 longQuest = _atom(fixtures, "quest-vote-enforcer-fork-fixture: long quest");
        _linkBy(admin, longQuest, subdomainOf, COLLECTION);
        bytes32 longTriple1 = _triple(fixtures, entry1, BEST_OF, longQuest);
        bytes32 longTriple2 = _triple(fixtures, entry2, BEST_OF, longQuest);
        // Started 3 days ago, ends in 14: the window stays open for 13 days.
        uint256 longEnd = block.timestamp + 14 days;
        _scheduleBy(admin, longQuest, start, longEnd);
        Delegation memory collectionVoice = _aToB();
        Delegation memory daoVoice = _aToBDao();

        _redeemLong(walletB, _chain1(collectionVoice), longQuest, entry1, longEnd, _depositExec(walletA, longTriple1, VOTE));
        _upgradeThroughTheTimelock(address(new QuestVoteEnforcerV2Mock()));
        assertEq(QuestVoteEnforcerV2Mock(address(enforcer)).version(), 2);

        assertTrue(enforcer.isUsed(address(MANAGER), _hash(collectionVoice), longQuest), "flag lost");
        bytes memory again = _depositExec(walletA, longTriple2, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(collectionVoice), longQuest)
        );
        _redeemLong(walletB, _chain1(collectionVoice), longQuest, entry2, longEnd, again);

        uint256 before = VAULT.getShares(walletA, longTriple2, curveId);
        _redeemLong(walletB, _chain1(daoVoice), longQuest, entry2, longEnd, _depositExec(walletA, longTriple2, VOTE));
        assertGt(VAULT.getShares(walletA, longTriple2, curveId), before, "the voice signed before did not vote");
    }

    /// `_redeem` for a quest scheduled `start .. questEnd`.
    function _redeemLong(
        address redeemer,
        Delegation[] memory chain,
        bytes32 questId,
        bytes32 entry,
        uint256 questEnd,
        bytes memory exec
    ) internal {
        QuestVoteEnforcer.Args memory a = _argsOf(questId, entry);
        a.endsOn = QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(questEnd)), admin: admin});
        _redeemMany(redeemer, _asList(_context(chain, abi.encode(a))), _asList(exec));
    }

    /// The Safe's pause stops every vote through the enforcer at once, a delegate's and the
    /// wallet's own redemption alike; a deposit from the wallet directly never meets the enforcer
    /// and goes on; unpausing lets votes through.
    function test_Fork_Pause_StopsVotesThroughTheEnforcerOnly() public {
        _toWindow();
        vm.prank(safe);
        enforcer.pause();

        Delegation[] memory delegated = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _redeem(walletB, delegated, quest, entry1, exec);

        Delegation[] memory own = _chain1(_self(vaA, walletA, pkA));
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _redeem(walletA, own, quest, entry1, exec);

        vm.deal(walletA, walletA.balance + 1 ether);
        vm.prank(walletA);
        VAULT.deposit{value: VOTE}(walletA, triple1, curveId, 0);
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "the direct vote did not land");

        vm.prank(safe);
        enforcer.unpause();
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(_aToB()), quest));
    }

    ////////////////////////////// Relay: narrowing, shared use (ADR 0004) //////////////////////////////

    function test_Fork_Relay_SubDelegateVotesWithinTheNarrowedCap() public {
        _toWindow();
        Delegation memory root = _aToB();
        Delegation memory relay = _relayBToCForA();
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(relay), quest, walletA, walletC);
        vm.expectEmit(true, true, true, true, address(enforcer));
        emit QuestVoteEnforcer.DelegationUsed(address(MANAGER), _hash(root), quest, walletA, walletC);
        _redeem(walletC, _chain2(relay, root), quest, entry1, _depositExec(walletA, triple1, 0.2 ether));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "shares not on the owner's wallet");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(root), quest), "root use not recorded");
    }

    function test_Fork_RevertWhen_RelayExceedsItsNarrowedCap() public {
        _toWindow();
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, triple1, 0.3 ether);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, 0.3 ether, 0.2 ether));
        _redeem(walletC, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_RelayVotesOutsideItsNarrowedDomain() public {
        _toWindow();
        Delegation[] memory chain = _chain2(_relayBToCForA(), _aToB());
        bytes memory exec = _depositExec(walletA, quest2Triple, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, quest));
        _redeem(walletC, chain, quest2, entry1, exec);
    }

    /// The delegate votes first; the sub-delegate then meets the root's flag.
    function test_Fork_RevertWhen_SubDelegateVotesAfterTheDelegate() public {
        _toWindow();
        Delegation memory root = _aToB();
        _redeem(walletB, _chain1(root), quest, entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain2(_relayBToCForA(), root);
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(root), quest));
        _redeem(walletC, chain, quest, entry2, exec);
    }

    /// The sub-delegate votes first; the delegate then meets the root's flag.
    function test_Fork_RevertWhen_DelegateVotesAfterTheSubDelegate() public {
        _toWindow();
        Delegation memory root = _aToB();
        _redeem(walletC, _chain2(_relayBToCForA(), root), quest, entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain1(root);
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(root), quest));
        _redeem(walletB, chain, quest, entry2, exec);
    }

    function test_Fork_RevertWhen_DelegateUsesTheDelegationTwice() public {
        _toWindow();
        Delegation memory d = _aToB();
        _redeem(walletB, _chain1(d), quest, entry1, _depositExec(walletA, triple1, VOTE));
        Delegation[] memory chain = _chain1(d);
        bytes memory exec = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(d), quest));
        _redeem(walletB, chain, quest, entry2, exec);
    }

    /// Two chains through the same root in one call: the second meets the first one's flag.
    function test_Fork_RevertWhen_TwoChainsOfOneRootInOneCall() public {
        _toWindow();
        Delegation memory root = _aToB();
        Delegation memory leafSelf = _sign(
            pkB, _delegation(walletB, walletB, _hash(root), _only(_qve(walletA, COLLECTION, CAP)), 5)
        );
        bytes[] memory contexts = new bytes[](2);
        bytes[] memory execs = new bytes[](2);
        contexts[0] = _context(_chain2(leafSelf, root), _args(quest, entry1));
        execs[0] = _depositExec(walletA, triple1, VOTE);
        contexts[1] = _context(_chain1(root), _args(quest, entry2));
        execs[1] = _depositExec(walletA, triple2, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, _hash(root), quest));
        _redeemMany(walletB, contexts, execs);
    }

    /// A delegate votes their own voice and two carried voices in one transaction (ADR 0006). C's
    /// own voice goes through a delegation from C's voting account, delegated like the two others
    /// (ADR 0129).
    function test_Fork_DelegateVotesThreeVoicesInOneTransaction() public {
        _toWindow();
        bytes[] memory contexts = new bytes[](3);
        bytes[] memory execs = new bytes[](3);
        contexts[0] = _context(_chain1(_self(vaC, walletC, pkC)), _args(quest, entry1));
        execs[0] = _depositExec(walletC, triple1, VOTE);
        contexts[1] = _context(_chain1(_bToC()), _args(quest, entry1));
        execs[1] = _depositExec(walletB, triple1, VOTE);
        contexts[2] = _context(_chain2(_relayBToCForA(), _aToB()), _args(quest, entry1));
        execs[2] = _depositExec(walletA, triple1, VOTE);
        _redeemMany(walletC, contexts, execs);
        assertGt(VAULT.getShares(walletC, triple1, curveId), 0, "C's voice");
        assertGt(VAULT.getShares(walletB, triple1, curveId), 0, "B's voice");
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0, "A's voice");
    }

    ////////////////////////////// Delegated limits //////////////////////////////

    function test_Fork_RevertWhen_DelegateRedeems() public {
        vm.prank(walletA);
        VAULT.deposit{value: VOTE}(walletA, triple1, curveId, 0);
        _toWindow();
        uint256 shares = VAULT.getShares(walletA, triple1, curveId);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _redeemExec(walletA, triple1, shares);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateCannotRedeem.selector, walletB, walletA));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_Delegate_DepositsExactlyTheCap() public {
        _toWindow();
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, CAP));
    }

    function test_Fork_RevertWhen_DelegateExceedsTheCap() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, CAP + 1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegateDepositsOnAnotherCurve() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = abi.encodePacked(
            address(VAULT), VOTE, abi.encodeCall(IMultiVault.deposit, (walletA, triple1, OTHER_CURVE, 0))
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CurveNotDefault.selector, OTHER_CURVE, curveId));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    ////////////////////////////// Window edges //////////////////////////////

    /// Past-start schedule, no warp: the quest started 3 days ago, so a delegate votes at once.
    function test_Fork_PastStart_DelegateVotesWithoutWarping() public {
        assertEq(block.timestamp, start + OPENS, "setUp schedule is not 3 days old");
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
        assertGt(VAULT.getShares(walletA, triple1, curveId), 0);
    }

    function test_Fork_Delegate_VotesAtTheOpening() public {
        vm.warp(start + OPENS);
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
    }

    function test_Fork_Delegate_VotesAtTheClosing() public {
        vm.warp(end - CLOSES);
        _redeem(walletB, _chain1(_aToB()), quest, entry1, _depositExec(walletA, triple1, VOTE));
    }

    function test_Fork_RevertWhen_DelegateVotesBeforeTheOpening() public {
        vm.warp(start + OPENS - 1);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, start, end, start + OPENS - 1)
        );
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegateVotesAfterTheClosing() public {
        vm.warp(end - CLOSES + 1);
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, quest, start, end, end - CLOSES + 1)
        );
        _redeem(walletB, chain, quest, entry1, exec);
    }

    ////////////////////////////// Schedule authority (ADR 0002) //////////////////////////////

    /// Args on `quest`/`entry1` whose start is `startsOnAdmin`'s and whose end is `endsOnAdmin`'s.
    function _argsBy(uint256 s, address startsOnAdmin, uint256 e, address endsOnAdmin)
        internal
        view
        returns (bytes memory)
    {
        QuestVoteEnforcer.Args memory a = _argsOf(quest, entry1);
        a.startsOn = QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(s)), admin: startsOnAdmin});
        a.endsOn = QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(e)), admin: endsOnAdmin});
        return abi.encode(a);
    }

    /// A schedule written and held by someone who is not a listed admin does not count.
    function test_Fork_RevertWhen_ScheduleIsHeldByAnUnlistedAccount() public {
        address impostor = makeAddr("impostor");
        uint256 fakeStart = start - 1 hours;
        _scheduleBy(impostor, quest, fakeStart, end);
        vm.warp(fakeStart + OPENS);
        bytes memory context = _context(_chain1(_aToB()), _argsBy(fakeStart, impostor, end, impostor));
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, impostor));
        _redeemMany(walletB, _asList(context), _asList(exec));
    }

    ////////////////////////////// The caller (ADR 0122) //////////////////////////////

    /// The enforcer names the canonical v1.3.0 DelegationManager, as the deploy script does.
    function test_Fork_TheEnforcerNamesTheCanonicalDelegationManager() public view {
        assertEq(address(enforcer.DELEGATION_MANAGER()), address(MANAGER));
    }

    /// Only the canonical DelegationManager runs the hook (spec ADR 0122): a chain that a wallet's
    /// voting account signed for another DelegationManager, here a fresh v1.3.0 deployment on the
    /// fork, is refused when that manager redeems it, before any vote rule is read.
    function test_Fork_RevertWhen_AnotherDelegationManagerRedeems() public {
        DelegationManager other = new DelegationManager(address(this));
        Delegation memory d = _delegation(vaA, walletB, ROOT_AUTHORITY, _only(_qve(walletA, COLLECTION, CAP)), 2);
        (uint8 v, bytes32 r, bytes32 s_) =
            vm.sign(pkA, MessageHashUtils.toTypedDataHash(other.getDomainHash(), other.getDelegationHash(d)));
        d.signature = abi.encodePacked(r, s_, v);
        _toWindow();
        ModeCode[] memory modes = new ModeCode[](1);
        modes[0] = ModeLib.encodeSimpleSingle();
        bytes[] memory contexts = _asList(_context(_chain1(d), _args(quest, entry1)));
        bytes[] memory executions = _asList(_depositExec(walletA, triple1, VOTE));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotDelegationManager.selector, address(other)));
        vm.prank(walletB);
        other.redeemDelegations(contexts, modes, executions);
    }

    /// Both dates come from one admin (spec ADR 0121): a second listed admin who holds the same
    /// schedule cannot lend the first its end date, and votes on its own pair.
    function test_Fork_RevertWhen_ScheduleWitnessesComeFromTwoAdmins() public {
        address admin2 = makeAddr("questAdmin2");
        vm.prank(safe);
        enforcer.setAdmin(admin2, true);
        _scheduleBy(admin2, quest, start, end);
        _toWindow();
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        bytes memory mixed = _context(_chain1(_aToB()), _argsBy(start, admin, end, admin2));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAdminsDiffer.selector, admin, admin2));
        _redeemMany(walletB, _asList(mixed), _asList(exec));

        uint256 before = VAULT.getShares(walletA, triple1, curveId);
        _redeemMany(walletB, _asList(_context(_chain1(_aToB()), _argsBy(start, admin2, end, admin2))), _asList(exec));
        assertGt(VAULT.getShares(walletA, triple1, curveId), before, "admin2's own pair did not vote");
    }

    /// A listed admin who created the schedule triple with the bare triple cost holds no shares
    /// on it, so it does not count (ADR 0002: an admin holds it): scheduling must stake.
    function test_Fork_RevertWhen_AdminCreatedTheScheduleWithoutStaking() public {
        bytes32 quest3 = _atom(admin, "quest-vote-enforcer-fork-fixture: quest 3");
        _linkBy(admin, quest3, subdomainOf, COLLECTION);
        bytes32 term = _triple(admin, entry1, BEST_OF, quest3);
        bytes32 startAtom = _atom(admin, vm.toString(start));
        bytes32 startTriple = _triple(admin, quest3, STARTS_ON, startAtom);
        _dateBy(admin, quest3, ENDS_ON, end);
        assertEq(VAULT.getShares(admin, startTriple, curveId), 0, "bare creation gave shares");
        _toWindow();
        Delegation[] memory chain = _chain1(_aToB());
        bytes memory exec = _depositExec(walletA, term, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, startTriple, admin));
        _redeem(walletB, chain, quest3, entry1, exec);
    }

    /// Delisting the admin withdraws its schedules from the next vote on: the quest's links are
    /// a second admin's, so the vote meets the schedule's admin.
    function test_Fork_RevertWhen_ScheduleAdminIsDelisted() public {
        address admin2 = makeAddr("questAdmin2");
        vm.prank(safe);
        enforcer.setAdmin(admin2, true);
        _linkBy(admin2, COLLECTION, isDomainOf, dao);
        _linkBy(admin2, quest, subdomainOf, COLLECTION);
        vm.prank(safe);
        enforcer.setAdmin(admin, false);
        _toWindow();
        QuestVoteEnforcer.Args memory a = _argsOf(quest, entry1);
        a.hopAdmins[0] = admin2;
        a.hopAdmins[1] = admin2;
        bytes memory context = _context(_chain1(_aToB()), abi.encode(a));
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, admin));
        _redeemMany(walletB, _asList(context), _asList(exec));
    }

    /// Delisting the admin withdraws its links from the next vote on (spec ADR 0150): the quest's
    /// schedule is a second admin's, so the vote meets the links' admin.
    function test_Fork_RevertWhen_LinkAdminIsDelisted() public {
        address admin2 = makeAddr("questAdmin2");
        vm.prank(safe);
        enforcer.setAdmin(admin2, true);
        _scheduleBy(admin2, quest, start, end);
        vm.prank(safe);
        enforcer.setAdmin(admin, false);
        _toWindow();
        bytes memory context = _context(_chain1(_aToB()), _argsBy(start, admin2, end, admin2));
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, admin));
        _redeemMany(walletB, _asList(context), _asList(exec));
    }

    ////////////////////////////// Expiry, revocation, foreign accounts //////////////////////////////

    function _expiring(uint256 expiry) internal view returns (Delegation memory) {
        Caveat[] memory c = new Caveat[](2);
        // forge-lint: disable-next-line(unsafe-typecast) - the expiries here are unix times, far below 2^128
        c[0] = Caveat({enforcer: TIMESTAMP_ENFORCER, terms: abi.encodePacked(uint128(0), uint128(expiry)), args: ""});
        c[1] = _qve(walletA, COLLECTION, CAP);
        return _sign(pkA, _delegation(vaA, walletB, ROOT_AUTHORITY, c, 6));
    }

    function test_Fork_Expiry_DelegateVotesBeforeTheExpiry() public {
        _toWindow();
        _redeem(walletB, _chain1(_expiring(block.timestamp + 1)), quest, entry1, _depositExec(walletA, triple1, VOTE));
    }

    function test_Fork_RevertWhen_DelegationExpired() public {
        _toWindow();
        Delegation[] memory chain = _chain1(_expiring(block.timestamp));
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(bytes("TimestampEnforcer:expired-delegation"));
        _redeem(walletB, chain, quest, entry1, exec);
    }

    function test_Fork_RevertWhen_DelegationIsRevoked() public {
        Delegation memory d = _aToB();
        _revoke(vaA, pkA, walletA, d);
        _toWindow();
        Delegation[] memory chain = _chain1(d);
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        vm.expectRevert(IDelegationManager.CannotUseADisabledDelegation.selector);
        _redeem(walletB, chain, quest, entry1, exec);
    }

    /// A stranger's voting account signs terms naming A's wallet: the vault refuses the deposit
    /// (A approved only its own voting account), so the stranger cannot vote in A's name.
    function test_Fork_RevertWhen_StrangerVotingAccountNamesAnotherWallet() public {
        _toWindow();
        Delegation memory forged =
            _sign(pkC, _delegation(vaC, walletB, ROOT_AUTHORITY, _only(_qve(walletA, COLLECTION, CAP)), 7));
        Delegation[] memory chain = _chain1(forged);
        bytes memory exec = _depositExec(walletA, triple1, VOTE);
        // MultiVault_SenderNotApproved(): selector from `cast sig`, revert seen on 0x2Ece.
        vm.expectRevert(bytes4(keccak256("MultiVault_SenderNotApproved()")));
        _redeem(walletB, chain, quest, entry1, exec);
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(forged), quest));
    }
}
