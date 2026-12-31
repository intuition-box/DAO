// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";

import {DeployQuestVoteEnforcer} from "../../script/DeployQuestVoteEnforcer.s.sol";
import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../../src/interfaces/IMultiVault.sol";

/// @notice The deploy script's chain checks and roles on a fork of 13579, where it reads every
///         setting from the environment (nothing is broadcast: inside a test, `vm.startBroadcast`
///         only records). Runs only when `INTUITION_TESTNET_RPC` is set, like the fork suite. Ids
///         are the testnet values of spec ADR 0008; testnet has no DAO triple and no
///         `is subdomain of` atom (spec ADR 0134), so setUp creates both on the fork. Offsets are
///         3 days / 1 day, the delay 0 (spec ADR 0132). The settings pinned on 1155 are tested in
///         test/DeployQuestVoteEnforcer.t.sol, the Safe's checks on the fork of 1155
///         (test/fork/MainnetLaunch.fork.t.sol).
contract DeployQuestVoteEnforcerForkTest is Test {
    IMultiVault internal constant VAULT = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
    bytes32 internal constant COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    bytes32 internal constant STARTS_ON = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    bytes32 internal constant ENDS_ON = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;
    /// The canonical Delegation Framework v1.3.0 DelegationManager, the same on 13579 and 1155.
    address internal constant MANAGER = 0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3;
    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;

    DeployQuestVoteEnforcer internal script;
    address internal deployer = makeAddr("deployer");
    bytes32 internal dao;
    bytes32 internal subdomainOf;
    bytes32 internal isDomainOf;
    /// Testnet has no Safe contracts: a test wallet stands in for it (spec ADR 0110).
    address internal safe = makeAddr("safe");
    address internal admin1 = makeAddr("questAdmin1");
    address internal admin2 = makeAddr("questAdmin2");

    function setUp() public {
        string memory rpc = vm.envOr("INTUITION_TESTNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        uint256 forkBlock = vm.envOr("INTUITION_FORK_BLOCK", uint256(0));
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);
        script = new DeployQuestVoteEnforcer();

        // Fork state only: a `(DAO, of, intuition.box)` triple of fixture atoms.
        address fixtures = makeAddr("fixtureCreator");
        vm.deal(fixtures, 10 ether);
        dao = _triple(
            fixtures,
            _atom(fixtures, "deploy-quest-vote-enforcer-fork-fixture: DAO"),
            _atom(fixtures, "deploy-quest-vote-enforcer-fork-fixture: of"),
            _atom(fixtures, "deploy-quest-vote-enforcer-fork-fixture: intuition.box")
        );
        subdomainOf = _atom(fixtures, "deploy-quest-vote-enforcer-fork-fixture: is subdomain of");
        isDomainOf = _atom(fixtures, "deploy-quest-vote-enforcer-fork-fixture: is domain of");
    }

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

    function _config() internal view returns (QuestVoteEnforcer.Config memory) {
        return QuestVoteEnforcer.Config({
            multiVault: VAULT,
            delegationManager: IDelegationManager(MANAGER),
            daoId: dao,
            collectionId: COLLECTION,
            bestOfId: BEST_OF,
            subdomainOfId: subdomainOf,
            isDomainOfId: isDomainOf,
            startsOnId: STARTS_ON,
            endsOnId: ENDS_ON,
            delegateOpens: OPENS,
            delegateCloses: CLOSES
        });
    }

    function _admins() internal view returns (address[] memory list) {
        list = new address[](2);
        list[0] = admin1;
        list[1] = admin2;
    }

    function _implementationOf(address proxy) internal view returns (address) {
        return address(uint160(uint256(vm.load(proxy, ERC1967Utils.IMPLEMENTATION_SLOT))));
    }

    function test_Deploy_SetsEveryParameter() public {
        DeployQuestVoteEnforcer.Deployment memory d = script.deploy(deployer, 13579, _config(), safe, _admins());
        QuestVoteEnforcer e = d.enforcer;
        assertEq(address(e.MULTI_VAULT()), address(VAULT));
        assertEq(address(e.DELEGATION_MANAGER()), MANAGER);
        assertEq(e.DAO_ID(), dao);
        assertEq(e.COLLECTION_ID(), COLLECTION);
        assertEq(e.BEST_OF_ID(), BEST_OF);
        assertEq(e.SUBDOMAIN_OF_ID(), subdomainOf);
        assertEq(e.IS_DOMAIN_OF_ID(), isDomainOf);
        assertEq(e.STARTS_ON_ID(), STARTS_ON);
        assertEq(e.ENDS_ON_ID(), ENDS_ON);
        assertEq(e.DELEGATE_OPENS(), OPENS);
        assertEq(e.DELEGATE_CLOSES(), CLOSES);
        assertEq(e.owner(), safe, "the Safe does not keep the admin list");
        assertEq(e.timelock(), address(d.timelock));
        assertEq(e.pauser(), safe);
        assertFalse(e.paused());
        assertTrue(e.isAdmin(admin1) && e.isAdmin(admin2));
        assertEq(_implementationOf(address(e)), address(d.implementation), "proxy points elsewhere");
    }

    /// The implementation holds no state and can never be initialized (spec ADR 0110).
    function test_Deploy_LeavesTheImplementationUninitializable() public {
        DeployQuestVoteEnforcer.Deployment memory d = script.deploy(deployer, 13579, _config(), safe, _admins());
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory a = _admins();
        assertEq(d.implementation.owner(), address(0));
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        d.implementation.initialize(c, safe, address(d.timelock), safe, a);
    }

    /// No delay at the launch (spec ADR 0132); the Safe proposes, cancels and executes; nobody but
    /// the Timelock administers it, and the deploying account keeps no role (spec ADRs 0110, 0119).
    function test_Deploy_TheTimelockStartsWithNoDelayAndOnlyTheSafeDrivesIt() public {
        TimelockController t = script.deploy(deployer, 13579, _config(), safe, _admins()).timelock;
        assertEq(t.getMinDelay(), 0);
        assertTrue(t.hasRole(t.PROPOSER_ROLE(), safe));
        assertTrue(t.hasRole(t.CANCELLER_ROLE(), safe));
        assertTrue(t.hasRole(t.EXECUTOR_ROLE(), safe));
        assertTrue(t.hasRole(t.DEFAULT_ADMIN_ROLE(), address(t)));
        assertFalse(t.hasRole(t.DEFAULT_ADMIN_ROLE(), safe));
        assertFalse(t.hasRole(t.EXECUTOR_ROLE(), address(0)), "anyone may execute");
        bytes32[4] memory roles = [t.DEFAULT_ADMIN_ROLE(), t.PROPOSER_ROLE(), t.CANCELLER_ROLE(), t.EXECUTOR_ROLE()];
        for (uint256 i; i < roles.length; ++i) {
            assertFalse(t.hasRole(roles[i], deployer), "the deployer kept a role");
        }
    }

    /// Off 1155, `run` reads every setting from the environment (the only test here that sets
    /// variables), and the account that calls it deploys.
    function test_Run_ReadsEveryValueFromTheEnvironment() public {
        vm.setEnv("EXPECTED_CHAIN_ID", "13579");
        vm.setEnv("MULTIVAULT_ADDRESS", vm.toString(address(VAULT)));
        vm.setEnv("DAO_TERM_ID", vm.toString(dao));
        vm.setEnv("COLLECTION_TERM_ID", vm.toString(COLLECTION));
        vm.setEnv("BEST_OF_TERM_ID", vm.toString(BEST_OF));
        vm.setEnv("SUBDOMAIN_OF_TERM_ID", vm.toString(subdomainOf));
        vm.setEnv("IS_DOMAIN_OF_TERM_ID", vm.toString(isDomainOf));
        vm.setEnv("STARTS_ON_TERM_ID", vm.toString(STARTS_ON));
        vm.setEnv("ENDS_ON_TERM_ID", vm.toString(ENDS_ON));
        vm.setEnv("SAFE_ADDRESS", vm.toString(safe));
        vm.setEnv("QUEST_ADMIN_ADDRESSES", string.concat(vm.toString(admin1), ",", vm.toString(admin2)));
        DeployQuestVoteEnforcer.Deployment memory d = script.run();
        QuestVoteEnforcer e = d.enforcer;
        assertEq(address(e.MULTI_VAULT()), address(VAULT));
        assertEq(address(e.DELEGATION_MANAGER()), MANAGER, "run does not name the canonical DelegationManager");
        assertEq(e.DELEGATE_OPENS(), OPENS);
        assertEq(e.DELEGATE_CLOSES(), CLOSES);
        assertEq(e.DAO_ID(), dao);
        assertEq(e.COLLECTION_ID(), COLLECTION);
        assertEq(e.BEST_OF_ID(), BEST_OF);
        assertEq(e.SUBDOMAIN_OF_ID(), subdomainOf);
        assertEq(e.IS_DOMAIN_OF_ID(), isDomainOf);
        assertEq(e.STARTS_ON_ID(), STARTS_ON);
        assertEq(e.ENDS_ON_ID(), ENDS_ON);
        assertEq(e.owner(), safe);
        assertEq(e.pauser(), safe);
        assertTrue(d.timelock.hasRole(d.timelock.PROPOSER_ROLE(), safe));
        assertTrue(e.isAdmin(admin1) && e.isAdmin(admin2));
        assertFalse(d.timelock.hasRole(d.timelock.DEFAULT_ADMIN_ROLE(), address(this)), "the deployer kept a role");
    }

    function test_RevertWhen_DeployOnAnotherChain() public {
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.WrongChain.selector, 1155, 13579));
        script.deploy(deployer, 1155, c, safe, a);
    }

    /// The other way round (B-1): a run against 13579 that the EVM calls 1155 is refused for its
    /// chain before the pins compare anything, so the error names the cause.
    function test_RevertWhen_TheEvmChainIdIsNotTheRpcs() public {
        vm.chainId(1155);
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address mainnetSafe = script.MAINNET_SAFE();
        address[] memory a = new address[](1);
        a[0] = mainnetSafe;
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.WrongChain.selector, 13579, 1155));
        script.deploy(deployer, 1155, c, mainnetSafe, a);
    }

    /// `run` uses the script's constants: 3 days and 1 day on every chain.
    function test_Script_OffsetsAreThreeDaysAndOneDay() public view {
        assertEq(script.DELEGATE_OPENS(), 3 days);
        assertEq(script.DELEGATE_CLOSES(), 1 days);
    }

    /// The upgrade delay is 0 at the launch on every chain; the Safe raises it later (spec ADR 0132).
    function test_Script_UpgradeDelayStartsAtZero() public view {
        assertEq(script.UPGRADE_DELAY(), 0);
    }

    /// `run` names the canonical DelegationManager, a constant of the script (spec ADR 0122).
    function test_Script_DelegationManagerIsTheCanonicalOne() public view {
        assertEq(script.DELEGATION_MANAGER(), MANAGER);
        assertGt(MANAGER.code.length, 0, "no DelegationManager on the fork");
    }

    /// A chain where the framework is missing: the enforcer would refuse every vote, so the script
    /// stops first.
    function test_RevertWhen_TheDelegationManagerHasNoCode() public {
        vm.etch(MANAGER, "");
        QuestVoteEnforcer.Config memory c = _config();
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NoCodeAt.selector, MANAGER));
        script.deploy(deployer, 13579, c, safe, a);
    }

    function test_RevertWhen_VaultHasNoCode() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.multiVault = IMultiVault(makeAddr("noCode"));
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NoCodeAt.selector, address(c.multiVault)));
        script.deploy(deployer, 13579, c, safe, a);
    }

    function test_RevertWhen_CollectionIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.collectionId = keccak256("not an atom");
        address[] memory a = _admins();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "COLLECTION_TERM_ID", c.collectionId)
        );
        script.deploy(deployer, 13579, c, safe, a);
    }

    function test_RevertWhen_BestOfIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.bestOfId = keccak256("not an atom");
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "BEST_OF_TERM_ID", c.bestOfId));
        script.deploy(deployer, 13579, c, safe, a);
    }

    function test_RevertWhen_SubdomainOfIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.subdomainOfId = keccak256("not an atom");
        address[] memory a = _admins();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "SUBDOMAIN_OF_TERM_ID", c.subdomainOfId)
        );
        script.deploy(deployer, 13579, c, safe, a);
    }

    /// A triple given as `is domain of`: a created term, but not an atom (spec ADR 0166). The DAO's
    /// counter-triple, since the DAO triple itself is refused before, as a second setting with its id.
    function test_RevertWhen_IsDomainOfIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.isDomainOfId = VAULT.getCounterIdFromTripleId(dao);
        assertTrue(VAULT.isTermCreated(c.isDomainOfId), "the counter-triple is not created");
        address[] memory a = _admins();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "IS_DOMAIN_OF_TERM_ID", c.isDomainOfId)
        );
        script.deploy(deployer, 13579, c, safe, a);
    }

    /// A triple id (here the `starts_on` triple of an existing quest) is not an atom.
    function test_RevertWhen_StartsOnIsATriple() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.startsOnId = 0x3c8927e703ba773d07b32ad55defd32eb0ad9b563b0abbcb56a6ed4e1bf6391e;
        address[] memory a = _admins();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "STARTS_ON_TERM_ID", c.startsOnId)
        );
        script.deploy(deployer, 13579, c, safe, a);
    }

    function test_RevertWhen_EndsOnIsNotAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.endsOnId = keccak256("not an atom");
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotAnAtom.selector, "ENDS_ON_TERM_ID", c.endsOnId));
        script.deploy(deployer, 13579, c, safe, a);
    }

    function test_RevertWhen_DaoIsNotCreated() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.daoId = keccak256("not a term");
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotATriple.selector, "DAO_TERM_ID", c.daoId));
        script.deploy(deployer, 13579, c, safe, a);
    }

    /// The DAO level is a triple (spec ADR 0112): an atom, even a created one, is refused. The
    /// fixture's DAO atom, since the collection is refused before, as a second setting with its id.
    function test_RevertWhen_DaoIsAnAtom() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.daoId = VAULT.calculateAtomId(bytes("deploy-quest-vote-enforcer-fork-fixture: DAO"));
        assertTrue(VAULT.isAtom(c.daoId), "the fixture's atom is not created");
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotATriple.selector, "DAO_TERM_ID", c.daoId));
        script.deploy(deployer, 13579, c, safe, a);
    }

    /// Two settings with one id are refused by their variables before the vault is read (spec ADR
    /// 0199): the DAO triple given as `is domain of`, and the collection given as the DAO.
    function test_RevertWhen_ASettingCarriesAnothersTermId() public {
        address[] memory a = _admins();
        QuestVoteEnforcer.Config memory c = _config();
        c.isDomainOfId = dao;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployQuestVoteEnforcer.SameTermId.selector, "DAO_TERM_ID", "IS_DOMAIN_OF_TERM_ID", dao
            )
        );
        script.deploy(deployer, 13579, c, safe, a);
        c = _config();
        c.daoId = COLLECTION;
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployQuestVoteEnforcer.SameTermId.selector, "DAO_TERM_ID", "COLLECTION_TERM_ID", COLLECTION
            )
        );
        script.deploy(deployer, 13579, c, safe, a);
    }

    /// The counter-triple of the DAO, a created term of type 2, is refused.
    function test_RevertWhen_DaoIsACounterTriple() public {
        QuestVoteEnforcer.Config memory c = _config();
        c.daoId = VAULT.getCounterIdFromTripleId(dao);
        assertTrue(VAULT.isTermCreated(c.daoId), "the counter-triple is not created");
        address[] memory a = _admins();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotATriple.selector, "DAO_TERM_ID", c.daoId));
        script.deploy(deployer, 13579, c, safe, a);
    }
}
