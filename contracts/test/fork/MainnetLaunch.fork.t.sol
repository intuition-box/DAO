// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {Delegation} from "@delegation-framework/utils/Types.sol";

import {DeployQuestVoteEnforcer, ISafe} from "../../script/DeployQuestVoteEnforcer.s.sol";
import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";
import {QuestVoteEnforcerV2Mock} from "../mocks/QuestVoteEnforcerV2Mock.sol";
import {DelegationFork} from "./DelegationFork.sol";

/// @notice The settings a Safe 1.3.0 changes through a transaction to itself, which a test sends by
///         pranking the Safe.
interface ISafeSettings {
    /// @notice Replaces `oldOwner`, listed after `prevOwner`, with `newOwner`.
    function swapOwner(address prevOwner, address oldOwner, address newOwner) external;
    /// @notice Adds a signer, at the head of the list, and sets the threshold.
    function addOwnerWithThreshold(address owner, uint256 threshold) external;
    /// @notice Removes `owner`, listed after `prevOwner`, and sets the threshold.
    function removeOwner(address prevOwner, address owner, uint256 threshold) external;
    /// @notice Sets the number of signatures a transaction needs.
    function changeThreshold(uint256 threshold) external;
    /// @notice Enables a module, which then executes through the Safe with no signature.
    function enableModule(address module) external;
}

/// @notice The mainnet launch on a fork of 1155, in its order (spec ADRs 0138-0140): setUp sends,
///         from the DAO's Safe, the calls the graph script prints for its batch (spec ADRs 0127,
///         0134); the deploy script deploys with the settings it pins, the Safe its only admin;
///         then the Safe schedules a quest, a delegate votes, an owner votes, the Safe pauses and
///         upgrades. Runs only when `INTUITION_MAINNET_RPC` is set, against a local anvil fork;
///         skipped otherwise.
contract MainnetLaunchForkTest is DelegationFork {
    IMultiVault internal constant MAINNET_VAULT = IMultiVault(0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e);
    address internal constant SAFE = 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658;
    /// The atoms the graph's triples link, read on 1155 at block 12848864 (2026-12-22).
    bytes32 internal constant DAO_ATOM = 0x5dc027fe54ecf0c80c68c69ee2875d8cde2fbd969387845a516016b2784b4b52;
    bytes32 internal constant INTUITION_BOX = 0x2cf7041d688c5c89d3a3771388d500214ba46c74e91d45f1c40081693ff8f34c;
    /// The quests level, `Intuition.box Quest` (spec ADR 0123).
    bytes32 internal constant MAINNET_COLLECTION = 0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c;
    /// The two proposals of the collection the app's admins scheduled, which the batch files
    /// (spec ADR 0139): "Give actionable feedback" and "Implement a feedback".
    bytes32 internal constant QUEST_1 = 0xa9330e885dd2c61fb2e72afa090b8a80949976d9623181813bb532994cf9dc6b;
    bytes32 internal constant QUEST_2 = 0x0ddf18a291822c9238c656cb60555ca5890c12b07d62b3c568546fdf4c5dc0a1;
    /// The predicates' data, as the graph script pins them on IPFS: the same data, the same ids.
    string internal constant OF = "ipfs://bafkreihh4wrsxwapbzvrg4nlhuuzpah36zths2uvq3ic25z5eidpdyylpy";
    string internal constant IS_DOMAIN_OF = "ipfs://bafkreidg67wcvkabnlpfjring3nriq6uiipg44da55qotuqe5gqjf2ujda";
    string internal constant IS_SUBDOMAIN_OF = "ipfs://bafkreihpqxg4546gyxnputlq3ln54cfpcfyie4ljnrupuecs2lpm53irua";
    string internal constant HAS_VOTING_ACCOUNT = "ipfs://bafkreie6rcicp6pmbvugvjjgezmigpdxpijhf4oivbkjijf5dl2mfle3qq";
    string internal constant HAS_DELEGATION_MANAGER =
        "ipfs://bafkreig3ipdjaipick466bqyup5anahhnxi5qofb4syjbgdfz5hxyjp2pq";
    /// An app admin, who holds the two quests' schedules on 1155.
    address internal constant APP_ADMIN = 0x868fE5943fc9F1f515b72601951eFA20B693Daf0;

    DeployQuestVoteEnforcer internal script;
    address internal deployer = makeAddr("deployer");
    /// The fork's state before the batch, to test a deployment that comes first.
    uint256 internal beforeTheGraph;
    bool internal hadTheGraph;

    TimelockController internal timelock;
    /// Whoever creates the fork's entries: who creates a term does not matter to the enforcer.
    address internal fixtures = makeAddr("fixtureCreator");
    /// The owner of a voice, and the delegate it names.
    User internal owner;
    User internal delegate;
    /// `(entry1, best of, quest)` for each of the two quests: the terms a vote deposits on.
    bytes32 internal entryOnQuest1;
    bytes32 internal entryOnQuest2;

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
        collection = MAINNET_COLLECTION;
        (, curveId) = vault.getBondingCurveConfig();
        script = new DeployQuestVoteEnforcer();
        hadTheGraph = vault.isTermCreated(script.MAINNET_SUBDOMAIN_OF_ID());
        beforeTheGraph = vm.snapshotState();
        // The Safe holds no TRUST today: it receives the batch's costs and the schedules' deposits.
        vm.deal(SAFE, 10 ether);
        _sendTheGraphBatchAsTheSafe();
    }

    /// The graph script's batch, in its order: the missing predicates, then the DAO triple, the
    /// collection's domain triple, and the two quests' claims (spec ADR 0134).
    function _sendTheGraphBatchAsTheSafe() internal {
        string[5] memory predicates = [OF, IS_DOMAIN_OF, IS_SUBDOMAIN_OF, HAS_VOTING_ACCOUNT, HAS_DELEGATION_MANAGER];
        for (uint256 i; i < predicates.length; ++i) {
            _atom(SAFE, predicates[i]);
        }
        bytes32 dao = _triple(SAFE, DAO_ATOM, vault.calculateAtomId(bytes(OF)), INTUITION_BOX);
        _triple(SAFE, MAINNET_COLLECTION, vault.calculateAtomId(bytes(IS_DOMAIN_OF)), dao);
        bytes32 subdomainOf = vault.calculateAtomId(bytes(IS_SUBDOMAIN_OF));
        _triple(SAFE, QUEST_1, subdomainOf, MAINNET_COLLECTION);
        _triple(SAFE, QUEST_2, subdomainOf, MAINNET_COLLECTION);
    }

    /// A created term of the triple type (1), as the deploy script reads the DAO's.
    function _isTriple(bytes32 id) internal view returns (bool) {
        return vault.isTermCreated(id) && vault.getVaultType(id) == 1;
    }

    function _safeAlone() internal pure returns (address[] memory list) {
        list = new address[](1);
        list[0] = SAFE;
    }

    function _deploy() internal returns (DeployQuestVoteEnforcer.Deployment memory) {
        return script.deploy(deployer, 1155, script.mainnetConfig(), SAFE, _safeAlone());
    }

    /// The deployment, then what the launch's votes need: the tree's top predicate, the quests'
    /// links held by the Safe (spec ADR 0154), an entry on each quest, a session open for delegates
    /// now (started 3 days ago, ends in 2), and an owner and a delegate onboarded as the app
    /// onboards them.
    function _launch() internal {
        _launchWithoutTheLinks();
        _holdTheQuestsLinks();
    }

    /// `_launch` up to the links, which nobody holds yet.
    function _launchWithoutTheLinks() internal {
        DeployQuestVoteEnforcer.Deployment memory d = _deploy();
        enforcer = d.enforcer;
        timelock = d.timelock;
        admin = SAFE;
        dao = script.MAINNET_DAO_ID();
        _setTheTreeThroughTheTimelock();
        vm.deal(fixtures, 1 ether);
        entry1 = _atom(fixtures, "mainnet-launch-fork-fixture: entry");
        entryOnQuest1 = _triple(fixtures, entry1, BEST_OF, QUEST_1);
        entryOnQuest2 = _triple(fixtures, entry1, BEST_OF, QUEST_2);
        start = block.timestamp - 3 days;
        end = block.timestamp + 2 days;
        _onboard(owner, "mainnetOwner");
        _onboard(delegate, "mainnetDelegate");
    }

    /// A fresh proxy takes the tree's top predicate from the Timelock, which the Safe drives in one
    /// batch of two calls at delay 0, the schedule then the execution (spec ADRs 0132, 0154).
    function _setTheTreeThroughTheTimelock() internal {
        bytes memory setTree =
            abi.encodeCall(QuestVoteEnforcer.initializeDomainTree, (vault.calculateAtomId(bytes(IS_DOMAIN_OF))));
        vm.startPrank(SAFE);
        timelock.schedule(address(enforcer), 0, setTree, bytes32(0), bytes32(0), 0);
        timelock.execute(address(enforcer), 0, setTree, bytes32(0), bytes32(0));
        vm.stopPrank();
    }

    /// The Safe, the only admin, holds the links from both quests up to the DAO (spec ADR 0150).
    function _holdTheQuestsLinks() internal {
        bytes32 subdomainOf = script.MAINNET_SUBDOMAIN_OF_ID();
        _linkBy(SAFE, collection, vault.calculateAtomId(bytes(IS_DOMAIN_OF)), dao);
        _linkBy(SAFE, QUEST_1, subdomainOf, collection);
        _linkBy(SAFE, QUEST_2, subdomainOf, collection);
    }

    /// The ids the deploy script pins are those the Safe's batch creates.
    function test_Graph_CreatesThePinnedIds() public view {
        bytes32 ofAtom = vault.calculateAtomId(bytes(OF));
        assertEq(vault.calculateTripleId(DAO_ATOM, ofAtom, INTUITION_BOX), script.MAINNET_DAO_ID());
        assertTrue(_isTriple(script.MAINNET_DAO_ID()), "no DAO triple");
        assertEq(vault.calculateAtomId(bytes(IS_SUBDOMAIN_OF)), script.MAINNET_SUBDOMAIN_OF_ID());
        assertTrue(vault.isAtom(script.MAINNET_SUBDOMAIN_OF_ID()), "no is subdomain of atom");
        bytes32 subdomainOf = script.MAINNET_SUBDOMAIN_OF_ID();
        assertTrue(_isTriple(vault.calculateTripleId(QUEST_1, subdomainOf, MAINNET_COLLECTION)), "quest 1 not filed");
        assertTrue(_isTriple(vault.calculateTripleId(QUEST_2, subdomainOf, MAINNET_COLLECTION)), "quest 2 not filed");
    }

    /// On 1155 `run` reads only `EXPECTED_CHAIN_ID`: every other variable holds a wrong value here,
    /// and the deployment still takes the pinned settings (the only test here that sets variables).
    function test_Run_DeploysWithThePinnedSettingsOnly() public {
        vm.setEnv("EXPECTED_CHAIN_ID", "1155");
        vm.setEnv("MULTIVAULT_ADDRESS", vm.toString(address(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91)));
        vm.setEnv("DAO_TERM_ID", vm.toString(DAO_ATOM));
        vm.setEnv("COLLECTION_TERM_ID", vm.toString(QUEST_1));
        vm.setEnv("BEST_OF_TERM_ID", vm.toString(QUEST_2));
        vm.setEnv("SUBDOMAIN_OF_TERM_ID", vm.toString(INTUITION_BOX));
        vm.setEnv("STARTS_ON_TERM_ID", vm.toString(QUEST_1));
        vm.setEnv("ENDS_ON_TERM_ID", vm.toString(QUEST_2));
        vm.setEnv("SAFE_ADDRESS", vm.toString(APP_ADMIN));
        vm.setEnv("QUEST_ADMIN_ADDRESSES", vm.toString(APP_ADMIN));
        DeployQuestVoteEnforcer.Deployment memory d = script.run();
        QuestVoteEnforcer e = d.enforcer;
        QuestVoteEnforcer.Config memory pinned = script.mainnetConfig();
        assertEq(address(e.MULTI_VAULT()), address(pinned.multiVault));
        assertEq(address(e.DELEGATION_MANAGER()), address(pinned.delegationManager));
        assertEq(e.DAO_ID(), pinned.daoId);
        assertEq(e.COLLECTION_ID(), pinned.collectionId);
        assertEq(e.BEST_OF_ID(), pinned.bestOfId);
        assertEq(e.SUBDOMAIN_OF_ID(), pinned.subdomainOfId);
        assertEq(e.STARTS_ON_ID(), pinned.startsOnId);
        assertEq(e.ENDS_ON_ID(), pinned.endsOnId);
        assertEq(e.DELEGATE_OPENS(), pinned.delegateOpens);
        assertEq(e.DELEGATE_CLOSES(), pinned.delegateCloses);
        assertEq(e.owner(), SAFE, "the Safe does not keep the admin list");
        assertEq(e.pauser(), SAFE);
        assertEq(e.timelock(), address(d.timelock));
        assertTrue(e.isAdmin(SAFE), "the Safe is not an admin");
        assertFalse(e.isAdmin(APP_ADMIN), "an app admin is listed");
        assertFalse(e.paused());
        address implementation = address(uint160(uint256(vm.load(address(e), ERC1967Utils.IMPLEMENTATION_SLOT))));
        assertEq(implementation, address(d.implementation));
    }

    /// The Timelock as on 13579: no delay at the launch (spec ADR 0132), the Safe alone drives it,
    /// and the deploying wallet keeps no role (spec ADR 0138).
    function test_Deploy_TheSafeAloneDrivesTheTimelock() public {
        TimelockController t = _deploy().timelock;
        assertEq(t.getMinDelay(), 0);
        assertTrue(t.hasRole(t.PROPOSER_ROLE(), SAFE));
        assertTrue(t.hasRole(t.CANCELLER_ROLE(), SAFE));
        assertTrue(t.hasRole(t.EXECUTOR_ROLE(), SAFE));
        assertTrue(t.hasRole(t.DEFAULT_ADMIN_ROLE(), address(t)));
        bytes32[4] memory roles = [t.DEFAULT_ADMIN_ROLE(), t.PROPOSER_ROLE(), t.CANCELLER_ROLE(), t.EXECUTOR_ROLE()];
        for (uint256 i; i < roles.length; ++i) {
            assertFalse(t.hasRole(roles[i], deployer), "the deployer kept a role");
            assertFalse(t.hasRole(roles[i], address(0)), "anyone holds a role");
        }
    }

    /// Before the Safe's batch, the `is subdomain of` atom is missing: the deployment stops, so the
    /// launch runs in its order (spec ADR 0138).
    function test_RevertWhen_TheGraphIsNotCreatedYet() public {
        if (hadTheGraph) vm.skip(true, "the graph already exists at the fork's block");
        vm.revertToState(beforeTheGraph);
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "SUBDOMAIN_OF_TERM_ID", c.subdomainOfId)
        );
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    /// `--chain`, `--chain-id`, `FOUNDRY_CHAIN_ID` and foundry.toml's `chain_id` set the EVM's chain
    /// id, which the pins read, while forge signs for the RPC's chain. A run against 1155 that the
    /// EVM calls 13579, with another Safe and admin, is refused before the pins are skipped (B-1).
    function test_RevertWhen_TheEvmChainIdIsNotTheRpcs() public {
        vm.chainId(13579);
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = new address[](1);
        a[0] = APP_ADMIN;
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.WrongChain.selector, 1155, 13579));
        script.deploy(deployer, 13579, c, APP_ADMIN, a);
    }

    /// Once the signers raise the threshold (spec ADR 0131), the same Safe still passes.
    function test_Deploy_AcceptsTheSafeAtTwoOfThree() public {
        vm.prank(SAFE);
        ISafeSettings(SAFE).changeThreshold(2);
        assertEq(_deploy().enforcer.owner(), SAFE);
    }

    /// A signer removed and added back moves to the head of the Safe's list: the same three signers
    /// in another order are still the Safe of spec ADR 0131.
    function test_Deploy_TakesTheSafesSignersInAnyOrder() public {
        address[] memory pinned = script.mainnetSafeSigners();
        vm.startPrank(SAFE);
        ISafeSettings(SAFE).removeOwner(pinned[1], pinned[2], 1);
        ISafeSettings(SAFE).addOwnerWithThreshold(pinned[2], 1);
        vm.stopPrank();
        address[] memory now_ = ISafe(SAFE).getOwners();
        assertEq(now_[0], pinned[2], "the signer did not move");
        assertEq(_deploy().enforcer.owner(), SAFE);
    }

    /// The three contracts are created by the account the deployment names, at its next three
    /// nonces, so the browser wallet that signs is the one that deploys (spec ADR 0138).
    function test_Deploy_TheNamedAccountCreatesTheThreeContracts() public {
        uint64 nonce = vm.getNonce(deployer);
        DeployQuestVoteEnforcer.Deployment memory d = _deploy();
        assertEq(address(d.implementation), vm.computeCreateAddress(deployer, nonce));
        assertEq(address(d.timelock), vm.computeCreateAddress(deployer, nonce + 1));
        assertEq(address(d.enforcer), vm.computeCreateAddress(deployer, nonce + 2));
    }

    /// A signer swapped for another: not the Safe of spec ADR 0131.
    function test_RevertWhen_TheSafeHasAnotherSigner() public {
        address[] memory pinned = script.mainnetSafeSigners();
        vm.prank(SAFE);
        ISafeSettings(SAFE).swapOwner(pinned[1], pinned[2], makeAddr("stranger"));
        address[] memory now_ = ISafe(SAFE).getOwners();
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.SafeSignersDiffer.selector, SAFE, pinned, now_));
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    /// A fourth signer, who could act alone at a threshold of one.
    function test_RevertWhen_TheSafeHasAFourthSigner() public {
        address[] memory pinned = script.mainnetSafeSigners();
        vm.prank(SAFE);
        ISafeSettings(SAFE).addOwnerWithThreshold(makeAddr("fourth"), 1);
        address[] memory now_ = ISafe(SAFE).getOwners();
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.SafeSignersDiffer.selector, SAFE, pinned, now_));
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    /// A module executes through the Safe with no signature, so its holder would pause and upgrade
    /// alone (finding F-1).
    function test_RevertWhen_TheSafeHasAModule() public {
        address module = makeAddr("module");
        vm.prank(SAFE);
        ISafeSettings(SAFE).enableModule(module);
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.SafeHasModule.selector, SAFE, module));
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    function test_RevertWhen_TheSafeHasNoCode() public {
        vm.etch(SAFE, "");
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NoCodeAt.selector, SAFE));
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    /// A wallet upgraded with EIP-7702 is refused whatever its delegate answers, here the Safe's
    /// own singleton: the wallet's key still signs alone.
    function test_RevertWhen_TheSafeIsAWalletUpgradedWithEip7702() public {
        address singleton = address(uint160(uint256(vm.load(SAFE, bytes32(0)))));
        vm.etch(SAFE, abi.encodePacked(hex"ef0100", singleton));
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotASafe.selector, SAFE));
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    function test_RevertWhen_TheSafeAnswersNoThreshold() public {
        vm.etch(SAFE, hex"00");
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotASafe.selector, SAFE));
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    ////////////////////////////// The launch, step by step (spec ADR 0139) //////////////////////////////

    /// The Safe schedules the first quest, and a delegated vote counts its dates: the delegate's
    /// browser key submits its delegation account's user operation, the deposit lands on the
    /// owner's wallet, paid by the owner's voting account, and the delegation is used for the quest.
    function test_Launch_ADelegatedVoteCountsTheSafesSchedule() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        Delegation memory voice = _delegate(owner, delegate.dm, collection, CAP, 1);
        uint256 budget = owner.va.balance;
        bool ok = _redeemOp(
            delegate,
            _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_1))),
            _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE))
        );
        assertTrue(ok, "the delegated vote failed");
        assertGt(vault.getShares(owner.wallet, entryOnQuest1, curveId), 0, "no shares on the owner");
        assertEq(vault.getShares(owner.va, entryOnQuest1, curveId), 0, "shares on the voting account");
        assertEq(vault.getShares(delegate.wallet, entryOnQuest1, curveId), 0, "shares on the delegate");
        assertEq(owner.va.balance, budget - VOTE, "the voting account did not pay the vote");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the delegation is not used");
    }

    /// An app admin's dates do not count: the Safe is the only admin (spec ADR 0139).
    function test_Launch_RevertWhen_ADelegatedVoteNamesAnAppAdminsSchedule() public {
        _launch();
        vm.deal(APP_ADMIN, 1 ether);
        _scheduleBy(APP_ADMIN, QUEST_1, start, end);
        Delegation memory voice = _delegate(owner, delegate.dm, collection, CAP, 1);
        bytes[] memory ctx = _asList(_context(_chain2(voice, _link(owner)), _argsBy(QUEST_1, start, end, APP_ADMIN)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, APP_ADMIN));
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// A quest the Safe has not scheduled takes no delegated vote, though the graph filed it: the
    /// Safe's dates exist for the first quest only.
    function test_Launch_RevertWhen_TheSafeHasNotScheduledTheQuest() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        Delegation memory voice = _delegate(owner, delegate.dm, collection, CAP, 1);
        bytes[] memory ctx = _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_2)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE));
        bytes32 startAtom = vault.calculateAtomId(bytes(vm.toString(start)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, QUEST_2, STARTS_ON, startAtom)
        );
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// An own vote needs no schedule, only the quest's links up to the DAO, which the graph batch
    /// filed for both quests and the Safe holds (spec ADRs 0134, 0139, 0154): the owner's browser
    /// key submits it.
    function test_Launch_AnOwnVoteOnAQuestTheGraphFiled() public {
        _launch();
        uint256 budget = owner.va.balance;
        bool ok = _redeemOp(
            owner,
            _asList(_context(_chain1(_link(owner)), _args(QUEST_2))),
            _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE))
        );
        assertTrue(ok, "the own vote failed");
        assertGt(vault.getShares(owner.wallet, entryOnQuest2, curveId), 0, "no shares on the owner");
        assertEq(vault.getShares(owner.va, entryOnQuest2, curveId), 0, "shares on the voting account");
        assertEq(owner.va.balance, budget - VOTE, "the voting account did not pay the vote");
    }

    /// A quest the graph did not file takes no vote through the delegation account, not even the
    /// owner's own (finding A-7).
    function test_Launch_RevertWhen_AnOwnVoteIsOnAQuestNotFiled() public {
        _launch();
        bytes32 unfiled = _atom(fixtures, "mainnet-launch-fork-fixture: a proposal");
        _triple(fixtures, unfiled, BEST_OF, collection);
        bytes32 entryOnUnfiled = _triple(fixtures, entry1, BEST_OF, unfiled);
        bytes[] memory ctx = _asList(_context(_chain1(_link(owner)), _args(unfiled)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnUnfiled, VOTE));
        vm.expectRevert(
            abi.encodeWithSelector(
                QuestVoteEnforcer.LinkMissing.selector, unfiled, script.MAINNET_SUBDOMAIN_OF_ID(), collection
            )
        );
        _redeemAs(owner.dm, ctx, exec);
    }

    /// Until the Safe holds the quests' links, no vote passes, the owner's own included: a link
    /// counts only while a listed admin holds it (spec ADRs 0150, 0154).
    function test_Launch_RevertWhen_TheSafeHoldsNoLinkYet() public {
        _launchWithoutTheLinks();
        bytes32 questLink = vault.calculateTripleId(QUEST_2, script.MAINNET_SUBDOMAIN_OF_ID(), collection);
        if (vault.getShares(SAFE, questLink, curveId) > 0) vm.skip(true, "the Safe holds the link at the fork's block");
        bytes[] memory ctx = _asList(_context(_chain1(_link(owner)), _args(QUEST_2)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, questLink, SAFE));
        _redeemAs(owner.dm, ctx, exec);
    }

    /// The Safe pauses: every vote stops, own votes too; it unpauses and they resume (spec ADR 0110).
    function test_Launch_TheSafePausesAndUnpauses() public {
        _launch();
        bytes[] memory ctx = _asList(_context(_chain1(_link(owner)), _args(QUEST_2)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE));
        vm.prank(SAFE);
        enforcer.pause();
        assertTrue(enforcer.paused());
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        _redeemAs(owner.dm, ctx, exec);
        vm.prank(SAFE);
        enforcer.unpause();
        _redeemAs(owner.dm, ctx, exec);
        assertGt(vault.getShares(owner.wallet, entryOnQuest2, curveId), 0, "the vote did not resume");
    }

    /// Nobody but the Safe pauses: not the deploying wallet, not an app admin.
    function test_Launch_RevertWhen_AnotherAccountPauses() public {
        _launch();
        vm.prank(deployer);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotThePauser.selector, deployer));
        enforcer.pause();
        vm.prank(APP_ADMIN);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotThePauser.selector, APP_ADMIN));
        enforcer.pause();
    }

    /// The Safe upgrades through the Timelock at delay 0, in one batch of two calls, the schedule
    /// then the execution (spec ADR 0132). A delegation signed before votes after, and every
    /// setting and role stays (spec ADR 0110).
    function test_Launch_TheSafeUpgradesAndADelegationSignedBeforeVotes() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        Delegation memory voice = _delegate(owner, delegate.dm, collection, CAP, 1);
        address next = address(new QuestVoteEnforcerV2Mock());
        bytes memory upgrade = abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (next, ""));
        vm.startPrank(SAFE);
        timelock.schedule(address(enforcer), 0, upgrade, bytes32(0), bytes32(0), 0);
        timelock.execute(address(enforcer), 0, upgrade, bytes32(0), bytes32(0));
        vm.stopPrank();
        address current = address(uint160(uint256(vm.load(address(enforcer), ERC1967Utils.IMPLEMENTATION_SLOT))));
        assertEq(current, next, "the upgrade did not land");
        assertEq(QuestVoteEnforcerV2Mock(address(enforcer)).version(), 2);
        assertEq(enforcer.owner(), SAFE);
        assertEq(enforcer.pauser(), SAFE);
        assertEq(enforcer.timelock(), address(timelock));
        assertTrue(enforcer.isAdmin(SAFE), "the Safe is no longer an admin");
        assertEq(enforcer.COLLECTION_ID(), MAINNET_COLLECTION);
        assertEq(enforcer.SUBDOMAIN_OF_ID(), script.MAINNET_SUBDOMAIN_OF_ID());
        assertEq(enforcer.IS_DOMAIN_OF_ID(), vault.calculateAtomId(bytes(IS_DOMAIN_OF)));
        bool ok = _redeemOp(
            delegate,
            _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_1))),
            _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE))
        );
        assertTrue(ok, "the delegation signed before the upgrade does not vote");
        assertGt(vault.getShares(owner.wallet, entryOnQuest1, curveId), 0, "no shares on the owner");
    }

    /// Nobody but the Safe upgrades: the deploying wallet cannot call the proxy, and an app admin
    /// cannot schedule on the Timelock.
    function test_Launch_RevertWhen_AnotherAccountUpgrades() public {
        _launch();
        address next = address(new QuestVoteEnforcerV2Mock());
        vm.prank(deployer);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotTheTimelock.selector, deployer));
        enforcer.upgradeToAndCall(next, "");
        bytes memory upgrade = abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (next, ""));
        bytes32 proposer = timelock.PROPOSER_ROLE();
        vm.prank(APP_ADMIN);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, APP_ADMIN, proposer)
        );
        timelock.schedule(address(enforcer), 0, upgrade, bytes32(0), bytes32(0), 0);
    }
}
