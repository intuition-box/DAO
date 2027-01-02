// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test, Vm} from "forge-std/Test.sol";
import {ModeLib, ModeCode} from "@erc7579/lib/ModeLib.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IEntryPoint} from "@account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "@account-abstraction/interfaces/PackedUserOperation.sol";

import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {Delegation, Caveat} from "@delegation-framework/utils/Types.sol";
import {DeleGatorCore} from "@delegation-framework/DeleGatorCore.sol";
import {MultiSigDeleGator} from "@delegation-framework/MultiSigDeleGator.sol";
import {SimpleFactory} from "@delegation-framework/utils/SimpleFactory.sol";

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice What the delegation fork suites share, on 13579 and on 1155: the framework's canonical
///         contracts, the accounts of a wallet (voting account, delegation account, browser key),
///         the manager link and the delegations its key signs, the args of a vote, and the
///         redemption by the delegation account, called directly or through a user operation. A
///         suite sets the network's vault, its collection, its DAO, the enforcer and the admin
///         whose schedule and links the args name.
abstract contract DelegationFork is Test {
    // Delegation Framework v1.3.0 canonical addresses (CLAUDE.local.md, plan "Accounts").
    IDelegationManager internal constant MANAGER = IDelegationManager(0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3);
    SimpleFactory internal constant FACTORY = SimpleFactory(0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c);
    address internal constant MULTISIG_IMPL = 0x56a9EdB16a0105eb5a4C54f4C062e2868844f3A7;
    IEntryPoint internal constant ENTRY_POINT = IEntryPoint(0x0000000071727De22E5E9d8BAf0edAc6f37da032);
    // The framework's caveats every manager link carries after the enforcer (spec ADR 0130), and
    // their code hashes, read with `cast codehash` on 13579 and 1155 (the same on both), 2026-12-22.
    address internal constant ALLOWED_TARGETS = 0x7F20f61b1f09b08D970938F6fa563634d65c4EeB;
    address internal constant ALLOWED_METHODS = 0x2c21fD0Cb9DC8445CB3fb0DC5E7Bb0Aca01842B5;
    address internal constant ALLOWED_CALLDATA = 0xc2b0d624c1c4319760C96503BA27C347F3260f55;
    bytes32 internal constant ALLOWED_TARGETS_CODEHASH =
        0x70e128c26997cf42e91e128d24465d23f86e569fec044d304cefc93044f46600;
    bytes32 internal constant ALLOWED_METHODS_CODEHASH =
        0xe249051b4b4239edfbefe4b8c6cae88c4bb5316b4abadc2c8c2519a022be215a;
    bytes32 internal constant ALLOWED_CALLDATA_CODEHASH =
        0x26a87ea53c698e47fbea2566d50d18964062d0c74bd0baebc60316393461bf84;

    /// The DM's CREATE2 salt, version 1 (spec ADR 0036).
    bytes32 internal constant DM_SALT = keccak256("quest.delegation-manager.v1");
    /// Length of the ERC1967Proxy creation code at the head of `votingAccountInitCode`.
    uint256 internal constant PROXY_CODE_LENGTH = 1008;
    bytes32 internal constant ROOT_AUTHORITY = bytes32(type(uint256).max);
    bytes32 internal constant USER_OP_EVENT =
        keccak256("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)");
    bytes32 internal constant USER_OP_REVERT_REASON =
        keccak256("UserOperationRevertReason(bytes32,address,uint256,bytes)");

    // The app's ontology atoms with the same ids on 13579 and 1155 (spec ADR 0008).
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    bytes32 internal constant STARTS_ON = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    bytes32 internal constant ENDS_ON = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;

    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;
    /// The depth the suites' links sign: 5, what the enforcer read in terms without one before the
    /// 224-byte terms became the only ones (spec ADR 0186).
    uint256 internal constant DEPTH = 5;
    /// The manager link's cap: the owner's total per quest (Q4 a).
    uint256 internal constant MANAGER_CAP = 1 ether;
    /// One delegation's cap per quest.
    uint256 internal constant CAP = 0.5 ether;
    uint256 internal constant VOTE = 0.1 ether;
    uint256 internal constant BUDGET = 5 ether;
    /// The gas limits of the suites' user operations, far above what any of them uses: 500,000 for
    /// the verification, in the high half, and 15,000,000 for the call.
    uint256 internal constant FORK_GAS_LIMITS = (uint256(500_000) << 128) | uint256(15_000_000);
    /// The pre-verification gas of every user operation of the suites, the app's
    /// (`PRE_VERIFICATION_GAS` in `packages/core/src/delegation/user-operation.ts`).
    uint256 internal constant PRE_VERIFICATION_GAS = 60_000;

    struct User {
        address wallet;
        uint256 pk;
        address key;
        uint256 keyPk;
        address va;
        address dm;
    }

    /// Each wallet's signed manager link, ABI-encoded (a Delegation cannot be copied to storage).
    mapping(address wallet => bytes link) internal managerLinkOf;

    /// The network's MultiVault, its quests level (spec ADR 0123) and the DAO, where the path of
    /// every vote ends (spec ADR 0154).
    IMultiVault internal vault;
    bytes32 internal collection;
    bytes32 internal dao;
    QuestVoteEnforcer internal enforcer;
    uint256 internal curveId;
    /// The session of the quests the suite schedules, and the admin whose dates the args name.
    uint256 internal start;
    uint256 internal end;
    address internal admin;
    /// The entry the args vote on.
    bytes32 internal entry1;

    /// The framework is deployed on the fork at its canonical addresses, and the three caveats of
    /// the manager link run the code read on 13579 and 1155.
    function _checkTheFramework() internal view {
        assertGt(address(MANAGER).code.length, 0, "DelegationManager missing");
        assertGt(address(FACTORY).code.length, 0, "SimpleFactory missing");
        assertGt(MULTISIG_IMPL.code.length, 0, "MultiSigDeleGatorImpl missing");
        assertGt(address(ENTRY_POINT).code.length, 0, "EntryPoint missing");
        assertEq(ALLOWED_TARGETS.codehash, ALLOWED_TARGETS_CODEHASH, "AllowedTargetsEnforcer drift");
        assertEq(ALLOWED_METHODS.codehash, ALLOWED_METHODS_CODEHASH, "AllowedMethodsEnforcer drift");
        assertEq(ALLOWED_CALLDATA.codehash, ALLOWED_CALLDATA_CODEHASH, "AllowedCalldataEnforcer drift");
    }

    ////////////////////////////// Setup helpers //////////////////////////////

    function _onboard(User storage u, string memory name) internal {
        (u.wallet, u.pk) = makeAddrAndKey(name);
        (u.key, u.keyPk) = makeAddrAndKey(string.concat(name, "-key"));
        vm.deal(u.wallet, 1 ether);
        vm.deal(u.key, 1 ether);

        // 1. Voting account at its derived address, approved DEPOSIT only (ADR 0019), funded.
        u.va = FACTORY.deploy(enforcer.votingAccountInitCode(u.wallet), bytes32(0));
        assertEq(u.va, enforcer.votingAccountOf(u.wallet), "VA not at its derived address");
        vm.prank(u.wallet);
        vault.approve(u.va, 1);
        vm.deal(u.va, BUDGET);

        // 2. Delegation manager with [wallet], then the browser key added by the wallet.
        u.dm = _deployDm(u.wallet);
        assertTrue(_op(u.dm, u.pk, abi.encodeCall(MultiSigDeleGator.addSigner, (u.key)), u.wallet), "addSigner failed");

        // 4. The manager link, signed by the wallet through the VA, with its four caveats.
        managerLinkOf[u.wallet] =
            abi.encode(_sign(u.pk, _delegation(u.va, u.dm, ROOT_AUTHORITY, _managerCaveats(u.wallet, u.dm), 0)));
    }

    function _link(User storage u) internal view returns (Delegation memory) {
        return abi.decode(managerLinkOf[u.wallet], (Delegation));
    }

    function _dmInitCode(address wallet) internal view returns (bytes memory) {
        bytes memory head = enforcer.votingAccountInitCode(address(1));
        bytes memory proxy = new bytes(PROXY_CODE_LENGTH);
        for (uint256 i; i < PROXY_CODE_LENGTH; ++i) {
            proxy[i] = head[i];
        }
        address[] memory signers = new address[](1);
        signers[0] = wallet;
        return
            abi.encodePacked(
                proxy, abi.encode(MULTISIG_IMPL, abi.encodeCall(MultiSigDeleGator.initialize, (signers, 1)))
            );
    }

    function _dmOf(address wallet) internal view returns (address) {
        return vm.computeCreate2Address(DM_SALT, keccak256(_dmInitCode(wallet)), address(FACTORY));
    }

    function _deployDm(address wallet) internal returns (address dm) {
        dm = FACTORY.deploy(_dmInitCode(wallet), DM_SALT);
        assertEq(dm, _dmOf(wallet), "DM not at its derived address");
    }

    function _atom(address creator, string memory data) internal returns (bytes32 id) {
        id = vault.calculateAtomId(bytes(data));
        if (vault.isTermCreated(id)) return id;
        uint256 cost = vault.getAtomCost();
        bytes[] memory datas = new bytes[](1);
        datas[0] = bytes(data);
        uint256[] memory assets = new uint256[](1);
        assets[0] = cost;
        vm.prank(creator);
        vault.createAtoms{value: cost}(datas, assets);
    }

    function _triple(address creator, bytes32 s, bytes32 p, bytes32 o) internal returns (bytes32 id) {
        id = vault.calculateTripleId(s, p, o);
        if (vault.isTermCreated(id)) return id;
        uint256 cost = vault.getTripleCost();
        bytes32[] memory ss = new bytes32[](1);
        bytes32[] memory ps = new bytes32[](1);
        bytes32[] memory os = new bytes32[](1);
        uint256[] memory assets = new uint256[](1);
        ss[0] = s;
        ps[0] = p;
        os[0] = o;
        assets[0] = cost;
        vm.prank(creator);
        vault.createTriples{value: cost}(ss, ps, os, assets);
    }

    function _scheduleBy(address holder, bytes32 questId, uint256 s, uint256 e) internal {
        _dateBy(holder, questId, STARTS_ON, s);
        _dateBy(holder, questId, ENDS_ON, e);
    }

    function _dateBy(address holder, bytes32 questId, bytes32 predicate, uint256 timestamp) internal {
        bytes32 atom = _atom(holder, vm.toString(timestamp));
        bytes32 triple = _triple(holder, questId, predicate, atom);
        vm.prank(holder);
        vault.deposit{value: 0.01 ether}(holder, triple, curveId, 0);
    }

    /// `(child, predicate, parent)`, created if missing, then a FOR deposit by `holder`: a link of
    /// the tree counts only while a listed admin holds it (spec ADR 0150).
    function _linkBy(address holder, bytes32 child, bytes32 predicate, bytes32 parent) internal returns (bytes32 link) {
        link = _triple(holder, child, predicate, parent);
        vm.prank(holder);
        vault.deposit{value: 0.01 ether}(holder, link, curveId, 0);
    }

    ////////////////////////////// Delegations //////////////////////////////

    function _qve(address wallet, bytes32 domainId, uint256 cap) internal view returns (Caveat memory) {
        return Caveat({
            enforcer: address(enforcer),
            terms: abi.encode(wallet, domainId, cap, address(0), bytes32(0), DEPTH, bytes32(0)),
            args: ""
        });
    }

    /// The manager link's enforcer caveat on the quests' level; a suite on a chain whose manager
    /// links name the DAO overrides it (spec ADR 0152).
    function _managerQve(address wallet, address dm) internal view virtual returns (Caveat memory) {
        return Caveat({
            enforcer: address(enforcer),
            terms: abi.encode(wallet, collection, MANAGER_CAP, dm, bytes32(0), DEPTH, bytes32(0)),
            args: ""
        });
    }

    /// The manager link's caveats (spec ADR 0130): the enforcer, then three of the framework's that
    /// no upgrade of the enforcer changes, each with empty args: the MultiVault as the only target,
    /// `deposit` and `depositBatch` as the only methods, and the wallet as the first argument of
    /// both, the receiver.
    function _managerCaveats(address wallet, address dm) internal view returns (Caveat[] memory list) {
        list = new Caveat[](4);
        list[0] = _managerQve(wallet, dm);
        list[1] = Caveat({enforcer: ALLOWED_TARGETS, terms: abi.encodePacked(address(vault)), args: ""});
        list[2] = Caveat({
            enforcer: ALLOWED_METHODS,
            terms: abi.encodePacked(IMultiVault.deposit.selector, IMultiVault.depositBatch.selector),
            args: ""
        });
        list[3] = Caveat({enforcer: ALLOWED_CALLDATA, terms: abi.encode(uint256(4), wallet), args: ""});
    }

    /// The owner's DM to `delegateDm`, signed by the owner's browser key, under the manager link.
    function _delegate(User storage from, address delegateDm, bytes32 domain, uint256 cap, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        return _sign(
            from.keyPk,
            _delegation(from.dm, delegateDm, _hash(_link(from)), _only(_qve(from.wallet, domain, cap)), salt)
        );
    }

    /// `carrier`'s DM passes `parent` on to `nextDm`, signed by the carrier's browser key (ADR 0004).
    function _relay(
        User storage carrier,
        Delegation memory parent,
        address nextDm,
        bytes32 domain,
        uint256 cap,
        uint256 salt
    ) internal view returns (Delegation memory) {
        address wallet = enforcer.getTermsInfo(parent.caveats[0].terms).wallet;
        return
            _sign(carrier.keyPk, _delegation(carrier.dm, nextDm, _hash(parent), _only(_qve(wallet, domain, cap)), salt));
    }

    /// Like `_delegate`, naming the delegate's manager link (spec ADR 0039).
    function _delegateLinked(User storage from, User storage to, bytes32 domain, uint256 cap, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        bytes memory terms = abi.encode(from.wallet, domain, cap, address(0), _hash(_link(to)), DEPTH, bytes32(0));
        return _sign(
            from.keyPk,
            _delegation(
                from.dm,
                to.dm,
                _hash(_link(from)),
                _only(Caveat({enforcer: address(enforcer), terms: terms, args: ""})),
                salt
            )
        );
    }

    /// Like `_relay`, naming the next delegate's manager link (spec ADR 0039).
    function _relayLinked(
        User storage carrier,
        Delegation memory parent,
        User storage to,
        bytes32 domain,
        uint256 cap,
        uint256 salt
    ) internal view returns (Delegation memory) {
        address wallet = enforcer.getTermsInfo(parent.caveats[0].terms).wallet;
        bytes memory terms = abi.encode(wallet, domain, cap, address(0), _hash(_link(to)), DEPTH, bytes32(0));
        return _sign(
            carrier.keyPk,
            _delegation(
                carrier.dm,
                to.dm,
                _hash(parent),
                _only(Caveat({enforcer: address(enforcer), terms: terms, args: ""})),
                salt
            )
        );
    }

    function _only(Caveat memory c) internal pure returns (Caveat[] memory list) {
        list = new Caveat[](1);
        list[0] = c;
    }

    function _sign(uint256 pk, Delegation memory d) internal view returns (Delegation memory) {
        bytes32 digest = MessageHashUtils.toTypedDataHash(MANAGER.getDomainHash(), MANAGER.getDelegationHash(d));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        d.signature = abi.encodePacked(r, s, v);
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

    function _hash(Delegation memory d) internal pure returns (bytes32) {
        return MANAGER.getDelegationHash(d);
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

    function _chain3(Delegation memory leaf, Delegation memory mid, Delegation memory root)
        internal
        pure
        returns (Delegation[] memory c)
    {
        c = new Delegation[](3);
        c[0] = leaf;
        c[1] = mid;
        c[2] = root;
    }

    ////////////////////////////// Args, executions, redemption //////////////////////////////

    function _args(bytes32 questId) internal view returns (bytes memory) {
        return _argsWith(questId, start, end);
    }

    /// The args of a vote on entry 1 whose witnesses are the admin's `startsOn` and `endsOn`.
    function _argsWith(bytes32 questId, uint256 startsOn, uint256 endsOn) internal view returns (bytes memory) {
        return _argsBy(questId, startsOn, endsOn, admin);
    }

    /// The args of a vote on entry 1 whose witnesses are `holder`'s `startsOn` and `endsOn`, on
    /// the path from the quest up to the DAO through the quests, both of whose links the admin
    /// holds (spec ADR 0154). No external call, so a test may build them after `expectRevert`.
    function _argsBy(bytes32 questId, uint256 startsOn, uint256 endsOn, address holder)
        internal
        view
        returns (bytes memory)
    {
        QuestVoteEnforcer.Args memory a;
        a.sessionId = questId;
        a.entryIds = new bytes32[](1);
        a.entryIds[0] = entry1;
        a.startsOn = QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(startsOn)), admin: holder});
        a.endsOn = QuestVoteEnforcer.ScheduleWitness({timestamp: bytes(vm.toString(endsOn)), admin: holder});
        a.path = new bytes32[](2);
        a.path[0] = collection;
        a.path[1] = dao;
        a.hopAdmins = new address[](2);
        a.hopAdmins[0] = admin;
        a.hopAdmins[1] = admin;
        return abi.encode(a);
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
        return
            abi.encodePacked(
                address(vault), amount, abi.encodeCall(IMultiVault.deposit, (receiver, termId, curveId, 0))
            );
    }

    /// A one-term `depositBatch` of `amount` on `termId` for `receiver`.
    function _depositBatchExec(address receiver, bytes32 termId, uint256 amount) internal view returns (bytes memory) {
        bytes32[] memory termIds = new bytes32[](1);
        termIds[0] = termId;
        uint256[] memory curveIds = new uint256[](1);
        curveIds[0] = curveId;
        uint256[] memory assets = new uint256[](1);
        assets[0] = amount;
        return abi.encodePacked(
            address(vault),
            amount,
            abi.encodeCall(IMultiVault.depositBatch, (receiver, termIds, curveIds, assets, new uint256[](1)))
        );
    }

    function _asList(bytes memory item) internal pure returns (bytes[] memory list) {
        list = new bytes[](1);
        list[0] = item;
    }

    function _modes(uint256 n) internal pure returns (ModeCode[] memory modes) {
        modes = new ModeCode[](n);
        for (uint256 i; i < n; ++i) {
            modes[i] = ModeLib.encodeSimpleSingle();
        }
    }

    /// The DM as redeemer, called directly: the revert reason reaches the test (in a user
    /// operation the EntryPoint swallows it, see `test_Fork_FailedUserOpIsReportedNotReverted`).
    function _redeemAs(address dm, bytes[] memory contexts, bytes[] memory executions) internal {
        ModeCode[] memory modes = _modes(contexts.length);
        vm.prank(dm);
        MANAGER.redeemDelegations(contexts, modes, executions);
    }

    /// The real path: the user's browser key signs and submits the DM's `redeemDelegations`.
    function _redeemOp(User storage u, bytes[] memory contexts, bytes[] memory executions) internal returns (bool) {
        (bool success,) = _redeemOpResult(u, contexts, executions);
        return success;
    }

    /// `_redeemOp`, with the revert data the EntryPoint reports for a failed execution.
    function _redeemOpResult(User storage u, bytes[] memory contexts, bytes[] memory executions)
        internal
        returns (bool success, bytes memory reason)
    {
        return _redeemOpUnder(u, contexts, executions, FORK_GAS_LIMITS);
    }

    /// `_redeemOpResult` under `gasLimits`, packed as `_opUnder` takes them.
    function _redeemOpUnder(User storage u, bytes[] memory contexts, bytes[] memory executions, uint256 gasLimits)
        internal
        returns (bool success, bytes memory reason)
    {
        return _opUnder(
            u.dm,
            u.keyPk,
            abi.encodeCall(DeleGatorCore.redeemDelegations, (contexts, _modes(contexts.length), executions)),
            u.key,
            gasLimits
        );
    }

    /// One user operation on `account`, signed by `signerPk` and submitted by `submitter` with zero
    /// fees: the account pays no prefund, the submitter pays the transaction. Returns the
    /// EntryPoint's `success` for the execution.
    function _op(address account, uint256 signerPk, bytes memory callData, address submitter) internal returns (bool) {
        (bool success,) = _opResult(account, signerPk, callData, submitter);
        return success;
    }

    /// `_op`, with the execution's revert data from `UserOperationRevertReason` (empty on success).
    function _opResult(address account, uint256 signerPk, bytes memory callData, address submitter)
        internal
        returns (bool success, bytes memory reason)
    {
        return _opUnder(account, signerPk, callData, submitter, FORK_GAS_LIMITS);
    }

    /// `_opResult` under `gasLimits`: the verification gas limit in the high half and the call gas
    /// limit in the low half, as the EntryPoint packs `accountGasLimits`.
    function _opUnder(address account, uint256 signerPk, bytes memory callData, address submitter, uint256 gasLimits)
        internal
        returns (bool success, bytes memory reason)
    {
        PackedUserOperation[] memory ops = _signedOp(account, signerPk, callData, gasLimits);
        vm.recordLogs();
        vm.prank(submitter, submitter);
        ENTRY_POINT.handleOps(ops, payable(submitter));
        return _opOutcome();
    }

    /// The user operation by which `account` runs `callData` under `gasLimits`, with zero fees and
    /// signed by `signerPk`, alone in the list `handleOps` takes.
    function _signedOp(address account, uint256 signerPk, bytes memory callData, uint256 gasLimits)
        internal
        view
        returns (PackedUserOperation[] memory ops)
    {
        PackedUserOperation memory op = PackedUserOperation({
            sender: account,
            nonce: DeleGatorCore(payable(account)).getNonce(),
            initCode: "",
            callData: callData,
            accountGasLimits: bytes32(gasLimits),
            preVerificationGas: PRE_VERIFICATION_GAS,
            gasFees: bytes32(0),
            paymasterAndData: "",
            signature: ""
        });
        bytes32 digest = DeleGatorCore(payable(account)).getPackedUserOperationTypedDataHash(op);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, digest);
        op.signature = abi.encodePacked(r, s, v);
        ops = new PackedUserOperation[](1);
        ops[0] = op;
    }

    /// What the EntryPoint logged for the one operation sent since `vm.recordLogs()`: its `success`,
    /// and the execution's revert data from `UserOperationRevertReason` (empty on success).
    function _opOutcome() internal view returns (bool success, bytes memory reason) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool reported;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(ENTRY_POINT)) continue;
            if (logs[i].topics[0] == USER_OP_EVENT) {
                (, success,,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
                reported = true;
            } else if (logs[i].topics[0] == USER_OP_REVERT_REASON) {
                (, reason) = abi.decode(logs[i].data, (uint256, bytes));
            }
        }
        if (!reported) revert("no UserOperationEvent");
    }
}
