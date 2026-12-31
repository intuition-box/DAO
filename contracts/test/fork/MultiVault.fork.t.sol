// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";

import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice The MultiVault errors these facts meet, as the vault declares them.
interface IMultiVaultErrors {
    error MultiVault_InsufficientBalance();
    error MultiVault_ArraysNotSameLength();
    error MultiVault_SenderNotApproved();
    error MultiVault_RedeemerNotApproved();
    error MultiVault_DepositBelowMinimumDeposit();
}

/// @notice What the MultiVault on 13579 refuses or accepts that `QuestVoteEnforcer` leaves to it:
///         the hook reads a vote's receiver, term ids and curve ids, and the vault checks the rest.
///         Each test names the check that relies on the fact. Skipped unless
///         `INTUITION_TESTNET_RPC` is set, like every fork suite; nothing is broadcast.
contract MultiVaultForkTest is Test {
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    uint256 internal constant VOTE = 0.01 ether;

    uint256 internal curveId;
    address internal wallet;
    address internal votingAccount;
    bytes32 internal entryTriple1;
    bytes32 internal entryTriple2;

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 forkBlock = vm.envOr("INTUITION_FORK_BLOCK", uint256(0));
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);
        (, curveId) = VAULT.getBondingCurveConfig();
        address fixtures = makeAddr("fixtures");
        vm.deal(fixtures, 100 ether);
        bytes32 bestOf = _atom(fixtures, "multivault-fork-fixture: best of");
        bytes32 quest = _atom(fixtures, "multivault-fork-fixture: quest");
        entryTriple1 = _triple(fixtures, _atom(fixtures, "multivault-fork-fixture: entry 1"), bestOf, quest);
        entryTriple2 = _triple(fixtures, _atom(fixtures, "multivault-fork-fixture: entry 2"), bestOf, quest);
        wallet = makeAddr("wallet");
        votingAccount = makeAddr("votingAccount");
        vm.deal(wallet, 10 ether);
        vm.deal(votingAccount, 10 ether);
    }

    /// The design's base: a voting account the wallet approved for deposits only deposits in the
    /// wallet's name, and the shares land on the wallet, none on the voting account.
    function test_Fork_AVotingAccountApprovedForDepositsDepositsForTheWallet() public {
        vm.prank(wallet);
        VAULT.approve(votingAccount, 1);
        vm.prank(votingAccount);
        VAULT.deposit{value: VOTE}(wallet, entryTriple1, curveId, 0);
        assertGt(VAULT.getShares(wallet, entryTriple1, curveId), 0);
        assertEq(VAULT.getShares(votingAccount, entryTriple1, curveId), 0);
    }

    /// A batch may name one term twice, and sends both amounts: the hook checks every term id,
    /// the repeated one too, and the cap bounds the value the batch sends, so a repeat buys no
    /// more than its amount (a voice weighs one whatever its amounts).
    function test_Fork_ABatchMayNameOneTermTwice() public {
        uint256 balance = wallet.balance;
        vm.prank(wallet);
        VAULT.depositBatch{value: 2 * VOTE}(
            wallet,
            _termIds(entryTriple1, entryTriple1),
            _numbers(curveId, curveId),
            _numbers(VOTE, VOTE),
            _numbers(0, 0)
        );
        assertEq(balance - wallet.balance, 2 * VOTE);
        assertGt(VAULT.getShares(wallet, entryTriple1, curveId), 0);
    }

    /// A batch that sends more than the sum of its amounts is refused, so the value the cap bounds
    /// (`value_`, the whole of what the voting account spends) is all deposited.
    function test_Fork_RevertWhen_ABatchSendsMoreThanItsAmounts() public {
        vm.prank(wallet);
        vm.expectRevert(IMultiVaultErrors.MultiVault_InsufficientBalance.selector);
        VAULT.depositBatch{value: 3 * VOTE}(
            wallet,
            _termIds(entryTriple1, entryTriple2),
            _numbers(curveId, curveId),
            _numbers(VOTE, VOTE),
            _numbers(0, 0)
        );
    }

    /// A batch that sends less than the sum of its amounts is refused too: no deposit is made on
    /// TRUST the voting account does not send.
    function test_Fork_RevertWhen_ABatchSendsLessThanItsAmounts() public {
        vm.prank(wallet);
        vm.expectRevert(IMultiVaultErrors.MultiVault_InsufficientBalance.selector);
        VAULT.depositBatch{value: VOTE}(
            wallet,
            _termIds(entryTriple1, entryTriple2),
            _numbers(curveId, curveId),
            _numbers(VOTE, VOTE),
            _numbers(0, 0)
        );
    }

    /// A batch with more curve ids than term ids is refused: check 5a reads the curve paired with
    /// each term id and leaves the extra ones to the vault.
    function test_Fork_RevertWhen_ABatchCarriesExtraCurveIds() public {
        uint256[] memory curves = new uint256[](3);
        curves[0] = curveId;
        curves[1] = curveId;
        curves[2] = curveId + 1;
        vm.prank(wallet);
        vm.expectRevert(IMultiVaultErrors.MultiVault_ArraysNotSameLength.selector);
        VAULT.depositBatch{value: 2 * VOTE}(
            wallet, _termIds(entryTriple1, entryTriple2), curves, _numbers(VOTE, VOTE), _numbers(0, 0)
        );
    }

    /// A deposit for a receiver that approved nobody is refused: beside check 1 (the receiver is
    /// the wallet of the terms), a voting account deposits only for a wallet that approved it.
    function test_Fork_RevertWhen_ADepositIsForAReceiverThatApprovedNobody() public {
        vm.prank(votingAccount);
        vm.expectRevert(IMultiVaultErrors.MultiVault_SenderNotApproved.selector);
        VAULT.deposit{value: VOTE}(wallet, entryTriple1, curveId, 0);
    }

    /// A sender approved for deposits only cannot redeem the wallet's shares: beside the hook's
    /// deposit-only rule (spec ADR 0129), no version of the enforcer could let a voting account
    /// redeem.
    function test_Fork_RevertWhen_ADepositOnlySenderRedeems() public {
        vm.prank(wallet);
        VAULT.approve(votingAccount, 1);
        vm.prank(votingAccount);
        VAULT.deposit{value: VOTE}(wallet, entryTriple1, curveId, 0);
        uint256 shares = VAULT.getShares(wallet, entryTriple1, curveId);
        vm.prank(votingAccount);
        vm.expectRevert(IMultiVaultErrors.MultiVault_RedeemerNotApproved.selector);
        VAULT.redeem(wallet, entryTriple1, curveId, shares, 0);
        assertEq(VAULT.getShares(wallet, entryTriple1, curveId), shares);
    }

    /// A deposit of zero is refused: the hook sets no minimum, and the vault's minimum keeps a
    /// vote of nothing out of its state.
    function test_Fork_RevertWhen_ADepositIsZero() public {
        vm.prank(wallet);
        vm.expectRevert(IMultiVaultErrors.MultiVault_DepositBelowMinimumDeposit.selector);
        VAULT.deposit{value: 0}(wallet, entryTriple1, curveId, 0);
    }

    function _atom(address fixtures, string memory data) internal returns (bytes32 id) {
        id = VAULT.calculateAtomId(bytes(data));
        if (VAULT.isTermCreated(id)) return id;
        uint256 cost = VAULT.getAtomCost();
        bytes[] memory datas = new bytes[](1);
        datas[0] = bytes(data);
        uint256[] memory assets = new uint256[](1);
        assets[0] = cost;
        vm.prank(fixtures);
        VAULT.createAtoms{value: cost}(datas, assets);
    }

    function _triple(address fixtures, bytes32 subject, bytes32 predicate, bytes32 object)
        internal
        returns (bytes32 id)
    {
        id = VAULT.calculateTripleId(subject, predicate, object);
        if (VAULT.isTermCreated(id)) return id;
        uint256 cost = VAULT.getTripleCost();
        bytes32[] memory subjects = new bytes32[](1);
        bytes32[] memory predicates = new bytes32[](1);
        bytes32[] memory objects = new bytes32[](1);
        uint256[] memory assets = new uint256[](1);
        subjects[0] = subject;
        predicates[0] = predicate;
        objects[0] = object;
        assets[0] = cost;
        vm.prank(fixtures);
        VAULT.createTriples{value: cost}(subjects, predicates, objects, assets);
    }

    function _termIds(bytes32 first, bytes32 second) internal pure returns (bytes32[] memory list) {
        list = new bytes32[](2);
        list[0] = first;
        list[1] = second;
    }

    function _numbers(uint256 first, uint256 second) internal pure returns (uint256[] memory list) {
        list = new uint256[](2);
        list[0] = first;
        list[1] = second;
    }
}
