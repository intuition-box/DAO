// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {console2} from "forge-std/console2.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC1967} from "@openzeppelin/contracts/interfaces/IERC1967.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {Ownable2StepUpgradeable} from "@openzeppelin/contracts-upgradeable/access/Ownable2StepUpgradeable.sol";
import {Delegation, Caveat, ModeCode} from "@delegation-framework/utils/Types.sol";
import {DeleGatorCore} from "@delegation-framework/DeleGatorCore.sol";

import {DeployQuestVoteEnforcer, ISafe} from "../../script/DeployQuestVoteEnforcer.s.sol";
import {RaiseUpgradeDelay} from "../../script/RaiseUpgradeDelay.s.sol";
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

/// @notice What a Safe 1.3.0 signs and runs: its nonce, the hash its signers sign, and the
///         transaction that hash names.
interface ISafeTransactions {
    /// @notice The nonce the Safe's next transaction takes.
    function nonce() external view returns (uint256);
    /// @notice The EIP-712 hash of a transaction, the `safeTxHash` the signers sign.
    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address refundReceiver,
        uint256 nonce
    ) external view returns (bytes32);
    /// @notice Runs a transaction its signatures approve.
    function execTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes memory signatures
    ) external payable returns (bool);
}

/// @notice Safe 1.3.0's batch contract, which runs the calls it is given, packed, one after the other.
interface IMultiSend {
    /// @notice Runs each packed call: operation, to, value, data length, data.
    function multiSend(bytes memory transactions) external payable;
}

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

/// @notice The launch on v3 on a fork of 1155, in its order (spec ADRs 0138-0140, 0163, 0166).
///         - setUp sends, from the DAO's Safe, the calls the graph script prints for its batch,
///           when the fork's block predates it (spec ADRs 0127, 0134).
///         - The deploy script deploys v3 on a new proxy, with the settings it pins, `is domain of`
///           among them, and the Safe its only admin.
///         - The Safe's batch backs the tree's three links, and pauses v2 when `LAUNCH_PAUSE_V2` is
///           true.
///         - Then the links the app signs on v3 vote (spec ADR 0159): the manager link, delegations
///           on every quest and on one quest, relays and a carrier's vote, in and outside the
///           window. The Safe schedules, pauses and upgrades.
///         With `LAUNCH_ENFORCER` naming the deployed proxy, `LAUNCH_DEPLOYER` the wallet that
///         deployed it and `LAUNCH_DEPLOY_BLOCK` the block of its first transaction, on a fork taken
///         after the deployment and before the Safe's batch, the suite runs on the deployed
///         contracts. It checks that their code is the build's, their settings the pins
///         and their powers the Safe's alone, and prints the batch and the hash the signers sign.
///         Runs only when `INTUITION_MAINNET_RPC` is set, against a local anvil fork; skipped
///         otherwise. The check of the links nobody holds yet skips itself once the Safe holds them.
contract MainnetLaunchForkTest is DelegationFork {
    IMultiVault internal constant MAINNET_VAULT = IMultiVault(0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e);
    address internal constant SAFE = 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658;
    /// The v2 proxy, deployed on 1155 on 2026-12-23 and named by no app: the batch may pause it
    /// (spec ADR 0163).
    QuestVoteEnforcer internal constant V2_PROXY = QuestVoteEnforcer(0x22AD5425b1e64e48D57f869C84b09853c31EdDC6);
    /// Safe 1.3.0's MultiSendCallOnly, its EIP-155 deployment, which the graph batch used on 1155.
    address internal constant MULTISEND_CALL_ONLY = 0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B;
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
    /// `is domain of` and the three links of the tree the graph batch created, which the Safe's
    /// batch backs (spec/plan/graph-domains.md, "The launch on v3"; read on 1155, 2026-12-23).
    bytes32 internal constant IS_DOMAIN_OF_PINNED = 0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83;
    bytes32 internal constant QUESTS_LINK = 0x5cb0b983121d9e5cdbbfd29f3007dd1e28458c18073c9a3f6a10b4fec4e4b5b0;
    bytes32 internal constant QUEST_1_LINK = 0xbf29f4545475a9a987eab526bb685e120a2afbd677aa80a7a66cc930259fdfb5;
    bytes32 internal constant QUEST_2_LINK = 0xded194a10c93d1966a680744bb11bdd455b0fc05c66a524b014862f09c7aa263;
    /// The depths the app signs on v3 until members choose one (spec ADR 0159): 8 for the manager
    /// link and for every quest, 0 for one quest.
    uint256 internal constant DEPTH_EVERY_QUEST = 8;
    uint256 internal constant DEPTH_ONE_QUEST = 0;
    /// The gas the app gives a vote: 300,000 to verify the user operation, and to its call 500,000
    /// plus 1,000,000 per chain (`VERIFICATION_GAS` in
    /// `packages/core/src/delegation/user-operation.ts`, `REDEEM_BASE_GAS` and
    /// `REDEEM_GAS_PER_CHAIN` in `vote.ts`).
    uint256 internal constant APP_VERIFICATION_GAS = 300_000;
    uint256 internal constant APP_CALL_GAS_BASE = 500_000;
    uint256 internal constant APP_CALL_GAS_PER_CHAIN = 1_000_000;
    /// Where the search for a vote's least call gas starts, and how close it ends.
    uint256 internal constant CALL_GAS_CEILING = 8_000_000;
    uint256 internal constant CALL_GAS_STEP = 1_000;
    /// OpenZeppelin's `Initializable` slot, ERC-7201 `openzeppelin.storage.Initializable`.
    bytes32 internal constant INITIALIZABLE = 0xf0c57e16840df040f15088dc2f81fe391c3923bec73e23a9662efc9c229c6a00;

    DeployQuestVoteEnforcer internal script;
    address internal deployer = makeAddr("deployer");
    /// The fork's state before the batch, to test a deployment that comes first.
    uint256 internal beforeTheGraph;
    bool internal hadTheGraph;
    /// The deployed proxy, from `LAUNCH_ENFORCER`; zero to deploy on the fork.
    address internal deployed;
    /// The wallet that deployed the launch's contracts: `LAUNCH_DEPLOYER` with `LAUNCH_ENFORCER`,
    /// else the script's wallet on the fork.
    address internal launchDeployer;
    /// The block of the deployment's first transaction, `LAUNCH_DEPLOY_BLOCK`, with `LAUNCH_ENFORCER`.
    uint256 internal deployBlock;
    /// Whether the Safe's batch also pauses v2: `LAUNCH_PAUSE_V2`, false when unset.
    bool internal pauseV2;

    TimelockController internal timelock;
    QuestVoteEnforcer internal implementation;
    /// Whoever creates the fork's entries: who creates a term does not matter to the enforcer.
    address internal fixtures = makeAddr("fixtureCreator");
    /// The owner of a voice, the delegate it names, and a third wallet the delegate passes it to.
    User internal owner;
    User internal delegate;
    User internal third;
    /// A second owner, onboarded by the gas tests only: the delegate passes its voice on too.
    User internal other;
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
        deployed = vm.envOr("LAUNCH_ENFORCER", address(0));
        launchDeployer = deployer;
        pauseV2 = vm.envOr("LAUNCH_PAUSE_V2", false);
        if (deployed != address(0)) {
            launchDeployer = vm.envAddress("LAUNCH_DEPLOYER");
            deployBlock = vm.envUint("LAUNCH_DEPLOY_BLOCK");
            assertGt(deployed.code.length, 0, "LAUNCH_ENFORCER holds no code at the fork's block");
        }
        // Once the graph exists, the Safe pays its own batch with what it holds (4.1 TRUST on
        // 2026-12-23). The fork then tops it up for the graph batch, the fixtures and the schedules.
        if (hadTheGraph) {
            (,,,, uint256 minDeposit,,,) = IMultiVaultConfig(address(vault)).getGeneralConfig();
            assertGe(SAFE.balance, 3 * minDeposit, "the Safe cannot pay its batch");
        }
        vm.deal(SAFE, SAFE.balance + 10 ether);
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

    /// A deployment by the script on the fork, whatever `LAUNCH_ENFORCER` says: the tests of the
    /// script use it.
    function _deploy() internal returns (DeployQuestVoteEnforcer.Deployment memory) {
        return script.deploy(deployer, 1155, script.mainnetConfig(), SAFE, _safeAlone());
    }

    /// The launch's deployment: the one `LAUNCH_ENFORCER` names, else the script's on the fork.
    function _deployment() internal returns (DeployQuestVoteEnforcer.Deployment memory d) {
        if (deployed == address(0)) return _deploy();
        d.enforcer = QuestVoteEnforcer(deployed);
        d.implementation = QuestVoteEnforcer(_implementationOf(deployed));
        d.timelock = TimelockController(payable(d.enforcer.timelock()));
    }

    function _implementationOf(address proxy) internal view returns (address) {
        return address(uint160(uint256(vm.load(proxy, ERC1967Utils.IMPLEMENTATION_SLOT))));
    }

    /// The deployment and the Safe's batch, then what the launch's votes need: an entry on each
    /// quest, a session open for delegates now (started 3 days ago, ends in 2), and three wallets
    /// onboarded as the app onboards them on v3.
    function _launch() internal {
        _deployAndOnboard();
        _sendTheSafesBatch();
    }

    /// The deployment, with no call of the Safe's batch yet, and the fixtures.
    function _deployAndOnboard() internal {
        DeployQuestVoteEnforcer.Deployment memory d = _deployment();
        enforcer = d.enforcer;
        timelock = d.timelock;
        implementation = d.implementation;
        admin = SAFE;
        dao = enforcer.DAO_ID();
        vm.deal(fixtures, 10 ether);
        entry1 = _atom(fixtures, "mainnet-launch-fork-fixture: entry");
        entryOnQuest1 = _triple(fixtures, entry1, BEST_OF, QUEST_1);
        entryOnQuest2 = _triple(fixtures, entry1, BEST_OF, QUEST_2);
        start = block.timestamp - 3 days;
        end = block.timestamp + 2 days;
        _onboard(owner, "mainnetOwner");
        _onboard(delegate, "mainnetDelegate");
        _onboard(third, "mainnetThird");
    }

    /// `is domain of`, the tree's top predicate, as the graph script pins it and the plan names it.
    function _isDomainOf() internal view returns (bytes32 id) {
        id = vault.calculateAtomId(bytes(IS_DOMAIN_OF));
        assertEq(id, IS_DOMAIN_OF_PINNED, "is domain of is not the plan's");
    }

    /// The tree's three links the graph batch created, as the plan names them.
    function _theTreesLinks() internal view returns (bytes32[3] memory links) {
        bytes32 subdomainOf = enforcer.SUBDOMAIN_OF_ID();
        links = [
            vault.calculateTripleId(collection, _isDomainOf(), dao),
            vault.calculateTripleId(QUEST_1, subdomainOf, collection),
            vault.calculateTripleId(QUEST_2, subdomainOf, collection)
        ];
        assertEq(links[0], QUESTS_LINK, "the quests' link is not the plan's");
        assertEq(links[1], QUEST_1_LINK, "quest 1's link is not the plan's");
        assertEq(links[2], QUEST_2_LINK, "quest 2's link is not the plan's");
    }

    /// The Safe's batch after the deployment, as `LAUNCH_PAUSE_V2` asks.
    function _theSafesBatch() internal view returns (address[] memory to, uint256[] memory value, bytes[] memory data) {
        return _theSafesBatch(pauseV2);
    }

    /// The Safe's batch after the deployment, call by call, as Den sends it (spec ADRs 0163, 0166):
    /// the vault's minimum on each of the tree's three links (spec ADR 0154), then, when
    /// `withThePause`, the pause of v2. `initialize` set `is domain of`, so the batch calls neither
    /// the new proxy nor its Timelock.
    function _theSafesBatch(bool withThePause)
        internal
        view
        returns (address[] memory to, uint256[] memory value, bytes[] memory data)
    {
        (,,,, uint256 minDeposit,,,) = IMultiVaultConfig(address(vault)).getGeneralConfig();
        bytes32[3] memory links = _theTreesLinks();
        uint256 count = withThePause ? 4 : 3;
        to = new address[](count);
        value = new uint256[](count);
        data = new bytes[](count);
        for (uint256 i; i < links.length; ++i) {
            to[i] = address(vault);
            value[i] = minDeposit;
            data[i] = abi.encodeCall(IMultiVault.deposit, (SAFE, links[i], curveId, 0));
        }
        if (withThePause) {
            to[3] = address(V2_PROXY);
            data[3] = abi.encodeCall(QuestVoteEnforcer.pause, ());
        }
    }

    /// The Safe's batch as its signers sign it: one transaction to MultiSendCallOnly, run by
    /// delegatecall (operation 1), its calls packed as `multiSend` reads them, with no gas refund,
    /// at the Safe's next nonce (finding G-2).
    function _theSafesTransaction() internal view returns (bytes memory payload, uint256 nonce, bytes32 safeTxHash) {
        payload = abi.encodeCall(IMultiSend.multiSend, (_theSafesPackedCalls()));
        nonce = ISafeTransactions(SAFE).nonce();
        safeTxHash = ISafeTransactions(SAFE)
            .getTransactionHash(MULTISEND_CALL_ONLY, 0, payload, 1, 0, 0, 0, address(0), address(0), nonce);
    }

    /// The batch's calls packed as `multiSend` reads them: operation, to, value, data length, data.
    function _theSafesPackedCalls() internal view returns (bytes memory packed) {
        (address[] memory to, uint256[] memory value, bytes[] memory data) = _theSafesBatch();
        for (uint256 i; i < to.length; ++i) {
            // operation 0, a call: MultiSendCallOnly refuses any other
            packed = abi.encodePacked(packed, uint8(0), to[i], value[i], data[i].length, data[i]);
        }
    }

    /// Sends the Safe's batch as the Safe, from the Safe's own balance.
    function _sendTheSafesBatch() internal {
        (address[] memory to, uint256[] memory value, bytes[] memory data) = _theSafesBatch();
        _sendAsTheSafe(to, value, data);
    }

    /// Sends each call as the Safe, in order.
    function _sendAsTheSafe(address[] memory to, uint256[] memory value, bytes[] memory data) internal {
        for (uint256 i; i < to.length; ++i) {
            vm.prank(SAFE);
            (bool ok, bytes memory reason) = to[i].call{value: value[i]}(data[i]);
            if (!ok) {
                // the call's own revert, so a test names the error
                assembly ("memory-safe") {
                    revert(add(reason, 32), mload(reason))
                }
            }
        }
    }

    /// The build's implementation code as it runs at `at`. UUPS keeps the implementation's own
    /// address in the immutable `__self`, so a copy deployed here holds its own address where the
    /// deployed one holds `at`.
    function _builtImplementationAt(address at) internal returns (bytes memory code) {
        address built = address(new QuestVoteEnforcer());
        code = built.code;
        uint256 replaced;
        for (uint256 i; i + 20 <= code.length; ++i) {
            bytes20 word;
            // the 20 bytes from `i`, the word's lower 12 bytes cleared
            assembly ("memory-safe") {
                word := and(mload(add(add(code, 32), i)), not(0xffffffffffffffffffffffff))
            }
            if (word != bytes20(built)) continue;
            for (uint256 j; j < 20; ++j) {
                code[i + j] = bytes20(at)[j];
            }
            ++replaced;
            i += 19;
        }
        assertGt(replaced, 0, "the build holds no __self");
    }

    /// The settings `initialize` set, read through `proxy`.
    function _configOf(QuestVoteEnforcer proxy) internal view returns (QuestVoteEnforcer.Config memory c) {
        c.multiVault = proxy.MULTI_VAULT();
        c.delegationManager = proxy.DELEGATION_MANAGER();
        c.daoId = proxy.DAO_ID();
        c.collectionId = proxy.COLLECTION_ID();
        c.bestOfId = proxy.BEST_OF_ID();
        c.subdomainOfId = proxy.SUBDOMAIN_OF_ID();
        c.isDomainOfId = proxy.IS_DOMAIN_OF_ID();
        c.startsOnId = proxy.STARTS_ON_ID();
        c.endsOnId = proxy.ENDS_ON_ID();
        c.delegateOpens = proxy.DELEGATE_OPENS();
        c.delegateCloses = proxy.DELEGATE_CLOSES();
    }

    ////////////////////////////// The links the app signs on v3 (spec ADR 0159) //////////////////////////////

    /// Every field of the terms, with no snapshot root: the 224 bytes the app signs on v3 (spec
    /// ADRs 0151, 0159).
    function _treeTerms(
        address wallet,
        bytes32 domain,
        uint256 cap,
        address manager,
        bytes32 delegateLink,
        uint256 maxDepth
    ) internal pure returns (bytes memory) {
        return abi.encode(
            QuestVoteEnforcer.Terms({
                wallet: wallet,
                domainId: domain,
                capPerSession: cap,
                manager: manager,
                delegateLink: delegateLink,
                maxDepth: maxDepth,
                snapshotRoot: bytes32(0)
            })
        );
    }

    /// The manager link as the app signs it on v3: on the DAO, at depth 8 (spec ADRs 0152, 0159).
    function _managerQve(address wallet, address dm) internal view override returns (Caveat memory) {
        return Caveat({
            enforcer: address(enforcer),
            terms: _treeTerms(wallet, dao, MANAGER_CAP, dm, bytes32(0), DEPTH_EVERY_QUEST),
            args: ""
        });
    }

    /// A delegation as the app signs it on v3: `from`'s delegation account to `to`'s, naming `to`'s
    /// manager link (spec ADR 0039), on `domain`, `maxDepth` levels deep, under `from`'s manager
    /// link.
    function _delegateOnTree(User storage from, User storage to, bytes32 domain, uint256 maxDepth, uint256 salt)
        internal
        view
        returns (Delegation memory)
    {
        bytes memory terms = _treeTerms(from.wallet, domain, CAP, address(0), _hash(_link(to)), maxDepth);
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

    /// A relay as the app signs it on v3: `carrier` passes `parent` on to `to`, naming `to`'s manager
    /// link, for the wallet whose voice `parent` carries (spec ADR 0004).
    function _relayOnTree(
        User storage carrier,
        Delegation memory parent,
        User storage to,
        bytes32 domain,
        uint256 maxDepth,
        uint256 salt
    ) internal view returns (Delegation memory) {
        address wallet = enforcer.getTermsInfo(parent.caveats[0].terms).wallet;
        bytes memory terms = _treeTerms(wallet, domain, CAP, address(0), _hash(_link(to)), maxDepth);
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

    /// A session the Safe files under `parent`, holding its link, and schedules from `s` to `e`,
    /// with entry 1 on it.
    function _sessionUnder(string memory name, bytes32 parent, uint256 s, uint256 e)
        internal
        returns (bytes32 session, bytes32 entryOnSession)
    {
        session = _atom(fixtures, name);
        _linkBy(SAFE, session, enforcer.SUBDOMAIN_OF_ID(), parent);
        _scheduleBy(SAFE, session, s, e);
        entryOnSession = _triple(fixtures, entry1, BEST_OF, session);
    }

    /// The args of a vote on entry 1 of `sessionId` scheduled from `start` to `end`, on `path`,
    /// every hop the Safe's.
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

    function _three(bytes32 a, bytes32 b, bytes32 c) internal pure returns (bytes32[] memory list) {
        list = new bytes32[](3);
        list[0] = a;
        list[1] = b;
        list[2] = c;
    }

    /// One vote on entry 1 of `sessionId`, for the owner, through `chain`, with `args`.
    function _vote(Delegation[] memory chain, bytes memory args, bytes32 entryOnSession)
        internal
        view
        returns (bytes[] memory contexts, bytes[] memory executions)
    {
        contexts = _asList(_context(chain, args));
        executions = _asList(_depositExec(owner.wallet, entryOnSession, VOTE));
    }

    /// The ids the deploy script pins are those the Safe's batch creates.
    function test_Graph_CreatesThePinnedIds() public view {
        bytes32 ofAtom = vault.calculateAtomId(bytes(OF));
        assertEq(vault.calculateTripleId(DAO_ATOM, ofAtom, INTUITION_BOX), script.MAINNET_DAO_ID());
        assertTrue(_isTriple(script.MAINNET_DAO_ID()), "no DAO triple");
        assertEq(vault.calculateAtomId(bytes(IS_SUBDOMAIN_OF)), script.MAINNET_SUBDOMAIN_OF_ID());
        assertTrue(vault.isAtom(script.MAINNET_SUBDOMAIN_OF_ID()), "no is subdomain of atom");
        assertEq(vault.calculateAtomId(bytes(IS_DOMAIN_OF)), script.MAINNET_IS_DOMAIN_OF_ID());
        assertTrue(vault.isAtom(script.MAINNET_IS_DOMAIN_OF_ID()), "no is domain of atom");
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
        vm.setEnv("IS_DOMAIN_OF_TERM_ID", vm.toString(DAO_ATOM));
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
        assertEq(e.IS_DOMAIN_OF_ID(), pinned.isDomainOfId);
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
        assertEq(_implementationOf(address(e)), address(d.implementation));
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

    /// The settings are set once, by the deployment: `initialize` refuses on the proxy and on the
    /// implementation, whoever calls it, so nobody sets `is domain of` again (spec ADRs 0110, 0166).
    function test_Deploy_RevertWhen_TheSettingsAreSetAgain() public {
        _deployAndOnboard();
        QuestVoteEnforcer.Config memory c = _configOf(enforcer);
        address[] memory a = _safeAlone();
        address t = address(timelock);
        vm.prank(SAFE);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        enforcer.initialize(c, SAFE, t, SAFE, a);
        vm.prank(t);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        implementation.initialize(c, SAFE, t, SAFE, a);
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
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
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
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        bytes[] memory ctx = _asList(_context(_chain2(voice, _link(owner)), _argsBy(QUEST_1, start, end, APP_ADMIN)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest1, VOTE));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotAnAdmin.selector, APP_ADMIN));
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// Before the Safe schedules a quest, a delegated vote whose witnesses name the Safe stops at one
    /// of three errors, and only these, the stops of the launch's step 6 (spec ADR 0161, finding
    /// G-5): `ScheduleAtomMissing` while nobody created the date atoms, here; `ScheduleTripleMissing`
    /// once they exist (`RevertWhen_TheSafeHasNotScheduledTheQuest`); `ScheduleNotHeld` once another
    /// account created the schedule triples (`RevertWhen_TheScheduleIsAnotherAccounts`).
    function test_Launch_RevertWhen_NoQuestIsScheduledYet() public {
        _launch();
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        bytes32 startAtom = vault.calculateAtomId(bytes(vm.toString(start)));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleAtomMissing.selector, startAtom));
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// A quest the Safe has not scheduled takes no delegated vote, though the graph filed it: the
    /// Safe's dates exist for the first quest only.
    function test_Launch_RevertWhen_TheSafeHasNotScheduledTheQuest() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        bytes[] memory ctx = _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_2)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE));
        bytes32 startAtom = vault.calculateAtomId(bytes(vm.toString(start)));
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.ScheduleTripleMissing.selector, QUEST_2, STARTS_ON, startAtom)
        );
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// A schedule an app admin created, which the Safe does not hold, does not count: the third stop
    /// of the launch's step 6 (finding G-5).
    function test_Launch_RevertWhen_TheScheduleIsAnotherAccounts() public {
        _launch();
        vm.deal(APP_ADMIN, 1 ether);
        _scheduleBy(APP_ADMIN, QUEST_1, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        bytes32 startAtom = vault.calculateAtomId(bytes(vm.toString(start)));
        bytes32 startTriple = vault.calculateTripleId(QUEST_1, STARTS_ON, startAtom);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.ScheduleNotHeld.selector, startTriple, SAFE));
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// A delegated vote above the delegation's cap per quest is refused, and the same vote at the
    /// cap passes (spec ADR 0012, finding G-4).
    function test_Launch_RevertWhen_ADelegatedVoteExceedsItsCap() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        bytes[] memory ctx = _asList(_context(_chain2(voice, _link(owner)), _args(QUEST_1)));
        bytes[] memory above = _asList(_depositExec(owner.wallet, entryOnQuest1, CAP + 1));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.CapExceeded.selector, CAP + 1, CAP));
        _redeemAs(delegate.dm, ctx, above);
        _redeemAs(delegate.dm, ctx, _asList(_depositExec(owner.wallet, entryOnQuest1, CAP)));
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the vote at the cap did not pass");
    }

    /// A delegation the owner's delegation account signs with no caveat, as its agent signer could
    /// (spec ADR 0105), takes no vote under the manager link: a delegated vote needs the link
    /// below the manager link to carry the enforcer (spec ADR 0167, finding I-1). The same voice
    /// with the enforcer passes.
    function test_Launch_RevertWhen_ADelegationCarriesNoEnforcer() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        Delegation memory bare =
            _sign(owner.keyPk, _delegation(owner.dm, delegate.dm, _hash(_link(owner)), new Caveat[](0), 1));
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain2(bare, _link(owner)), _args(QUEST_1), entryOnQuest1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationWithoutEnforcer.selector, owner.dm));
        _redeemAs(delegate.dm, ctx, exec);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 2);
        (ctx, exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        _redeemAs(delegate.dm, ctx, exec);
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the enforced voice did not vote");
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
    /// counts only while a listed admin holds it (spec ADRs 0150, 0154). Once the Safe backs them,
    /// the same vote passes, with no new signature.
    function test_Launch_RevertWhen_TheSafeHoldsNoLinkYet() public {
        _deployAndOnboard();
        bytes32 questLink = vault.calculateTripleId(QUEST_2, script.MAINNET_SUBDOMAIN_OF_ID(), collection);
        if (vault.getShares(SAFE, questLink, curveId) > 0) {
            vm.skip(true, "the Safe holds the link at the fork's block");
        }
        bytes[] memory ctx = _asList(_context(_chain1(_link(owner)), _args(QUEST_2)));
        bytes[] memory exec = _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE));
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.LinkNotHeld.selector, questLink, SAFE));
        _redeemAs(owner.dm, ctx, exec);
        _sendTheSafesBatch();
        _redeemAs(owner.dm, ctx, exec);
        assertGt(
            vault.getShares(owner.wallet, entryOnQuest2, curveId), 0, "the vote did not pass once the links are held"
        );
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
        vm.prank(launchDeployer);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotThePauser.selector, launchDeployer));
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
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        address next = address(new QuestVoteEnforcerV2Mock());
        bytes memory upgrade = abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (next, ""));
        vm.startPrank(SAFE);
        timelock.schedule(address(enforcer), 0, upgrade, bytes32(0), bytes32(0), 0);
        timelock.execute(address(enforcer), 0, upgrade, bytes32(0), bytes32(0));
        vm.stopPrank();
        assertEq(_implementationOf(address(enforcer)), next, "the upgrade did not land");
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

    /// Nobody upgrades but through the Timelock: neither the Safe nor the deploying wallet calls the
    /// proxy, and an app admin cannot schedule on the Timelock.
    function test_Launch_RevertWhen_AnotherAccountUpgrades() public {
        _launch();
        address next = address(new QuestVoteEnforcerV2Mock());
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotTheTimelock.selector, SAFE));
        enforcer.upgradeToAndCall(next, "");
        vm.prank(launchDeployer);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.NotTheTimelock.selector, launchDeployer));
        enforcer.upgradeToAndCall(next, "");
        bytes memory upgrade = abi.encodeCall(UUPSUpgradeable.upgradeToAndCall, (next, ""));
        bytes32 proposer = timelock.PROPOSER_ROLE();
        vm.prank(APP_ADMIN);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, APP_ADMIN, proposer)
        );
        timelock.schedule(address(enforcer), 0, upgrade, bytes32(0), bytes32(0), 0);
    }

    ////////////////////////////// The deployed contracts and the Safe's batch (spec ADR 0163) //////////////////////////////

    /// With `LAUNCH_ENFORCER`, the deployed contracts are those this build creates, with the settings
    /// the script pins: OpenZeppelin's proxy and Timelock and this build's implementation behind the
    /// proxy, created by `LAUNCH_DEPLOYER` at three nonces in a row, and the Safe alone in every role
    /// (spec ADRs 0110, 0138, 0163, 0166). Neither the Timelock's roles nor the admin list can be
    /// listed on chain, so the logs since `LAUNCH_DEPLOY_BLOCK` show who was given one (finding G-1).
    function test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins() public {
        if (deployed == address(0)) vm.skip(true, "LAUNCH_ENFORCER is not set");
        DeployQuestVoteEnforcer.Deployment memory d = _deployment();
        address impl = address(d.implementation);
        TimelockController t = d.timelock;
        _assertCreatedInARow(impl, address(t), deployed);
        assertEq(deployed.code, type(ERC1967Proxy).runtimeCode, "the proxy is not OpenZeppelin's ERC1967Proxy");
        assertEq(address(t).code, type(TimelockController).runtimeCode, "the Timelock is not OpenZeppelin's");
        assertEq(impl.code, _builtImplementationAt(impl), "the implementation is not this build's");
        assertEq(abi.encode(_configOf(d.enforcer)), abi.encode(script.mainnetConfig()), "the settings are not the pins");
        assertEq(d.enforcer.owner(), SAFE, "the Safe does not keep the admin list");
        assertEq(d.enforcer.pendingOwner(), address(0), "an owner is pending");
        assertEq(d.enforcer.pauser(), SAFE, "the Safe is not the pauser");
        assertEq(d.enforcer.timelock(), address(t), "the proxy names another Timelock");
        assertTrue(d.enforcer.isAdmin(SAFE), "the Safe is not an admin");
        assertFalse(d.enforcer.isAdmin(launchDeployer), "the deploying wallet is an admin");
        assertFalse(d.enforcer.paused(), "the enforcer is paused");
        assertEq(uint64(uint256(vm.load(deployed, INITIALIZABLE))), 1, "the proxy is not at version 1");
        assertEq(uint64(uint256(vm.load(impl, INITIALIZABLE))), type(uint64).max, "the implementation can be set up");
        assertEq(t.getMinDelay(), 0, "the Timelock has a delay");
        _assertTheTimelocksLogs(t);
        _assertTheProxysLogs(impl);
    }

    /// `LAUNCH_DEPLOYER` created the implementation, the Timelock and the proxy at three nonces in a
    /// row, in the script's order: a Timelock or a proxy it did not create, v2's among them, fails,
    /// and names what is missing (finding H-3).
    function _assertCreatedInARow(address impl, address t, address proxy) internal view {
        uint64 next = vm.getNonce(launchDeployer);
        bool found;
        for (uint64 n; n < next && !found; ++n) {
            if (vm.computeCreateAddress(launchDeployer, n) != impl) continue;
            found = true;
            assertLt(uint256(n) + 2, next, "the deployer did not create a Timelock and a proxy after the implementation");
            assertEq(vm.computeCreateAddress(launchDeployer, n + 1), t, "the deployer did not create the Timelock next");
            assertEq(vm.computeCreateAddress(launchDeployer, n + 2), proxy, "the deployer did not create the proxy next");
            console2.log(string.concat("created at the deployer's nonces ", vm.toString(n), " to ", vm.toString(n + 2)));
        }
        assertTrue(found, "LAUNCH_DEPLOYER did not create the implementation");
    }

    /// Every log `emitter` emitted from `LAUNCH_DEPLOY_BLOCK` to the fork's block, as the delay's
    /// script reads them.
    function _logsSinceTheDeployment(address emitter) internal returns (VmSafe.EthGetLogs[] memory) {
        return new RaiseUpgradeDelay().logsOf(emitter, deployBlock, block.number);
    }

    /// The Timelock's logs are its constructor's and nothing else (OpenZeppelin 5.0.2): the admin role
    /// to itself, the proposer, canceller and executor roles to the Safe, and its delay set to 0. No
    /// other grant, no role revoked, no operation scheduled.
    function _assertTheTimelocksLogs(TimelockController t) internal {
        VmSafe.EthGetLogs[] memory logs = _logsSinceTheDeployment(address(t));
        assertEq(logs.length, 5, "the Timelock emitted other logs than its constructor's");
        _assertGrant(logs[0], t.DEFAULT_ADMIN_ROLE(), address(t));
        _assertGrant(logs[1], t.PROPOSER_ROLE(), SAFE);
        _assertGrant(logs[2], t.CANCELLER_ROLE(), SAFE);
        _assertGrant(logs[3], t.EXECUTOR_ROLE(), SAFE);
        assertEq(logs[4].topics.length, 1, "not the delay's log");
        assertEq(logs[4].topics[0], TimelockController.MinDelayChange.selector, "not the delay's log");
        assertEq(logs[4].data, abi.encode(uint256(0), uint256(0)), "the delay was not set to 0");
    }

    function _assertGrant(VmSafe.EthGetLogs memory log, bytes32 role, address account) internal pure {
        assertEq(log.topics.length, 4, "not a grant");
        assertEq(log.topics[0], IAccessControl.RoleGranted.selector, "not a grant");
        assertEq(log.topics[1], role, "another role was granted");
        assertEq(log.topics[2], bytes32(uint256(uint160(account))), "a role was granted to another account");
    }

    /// The proxy's logs since the deployment: one upgrade, to the implementation, at its creation;
    /// every admin set is the Safe; no transfer of the admin list started.
    function _assertTheProxysLogs(address impl) internal {
        VmSafe.EthGetLogs[] memory logs = _logsSinceTheDeployment(deployed);
        uint256 upgrades;
        uint256 admins;
        for (uint256 i; i < logs.length; ++i) {
            bytes32 topic = logs[i].topics[0];
            if (topic == IERC1967.Upgraded.selector) {
                ++upgrades;
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(impl))), "an upgrade to another implementation");
            } else if (topic == QuestVoteEnforcer.AdminSet.selector) {
                ++admins;
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(SAFE))), "an admin other than the Safe was set");
            } else {
                assertNotEq(
                    topic, Ownable2StepUpgradeable.OwnershipTransferStarted.selector, "a transfer of the list started"
                );
            }
        }
        assertEq(upgrades, 1, "the proxy was upgraded since its deployment");
        assertGt(admins, 0, "no admin was set");
    }

    /// The Safe's batch, printed call by call for the signers to compare with the transactions Den
    /// shows before they sign (spec ADRs 0163, 0166). Paid from the Safe's balance, it backs the
    /// tree's three links with the vault's minimum.
    function test_Batch_TheSafesCallsBackTheLinks() public {
        _deployAndOnboard();
        (address[] memory to, uint256[] memory value, bytes[] memory data) = _theSafesBatch();
        uint256 total;
        for (uint256 i; i < to.length; ++i) {
            console2.log(
                string.concat(
                    "call ", vm.toString(i + 1), ": to ", vm.toString(to[i]), ", value ", vm.toString(value[i])
                )
            );
            console2.log(string.concat("  data ", vm.toString(data[i])));
            total += value[i];
        }
        uint256 balance = SAFE.balance;
        _sendTheSafesBatch();
        assertEq(SAFE.balance, balance - total, "the batch spent more than its values");
        bytes32[3] memory links = _theTreesLinks();
        for (uint256 i; i < links.length; ++i) {
            assertGt(vault.getShares(SAFE, links[i], curveId), 0, "the Safe does not hold a link");
        }
        assertEq(enforcer.IS_DOMAIN_OF_ID(), IS_DOMAIN_OF_PINNED, "is domain of is not the pin");
        assertEq(V2_PROXY.paused(), pauseV2, "v2's pause is not the batch's");
    }

    /// The batch as the signers sign it (finding G-2): the transaction's fields and its
    /// `safeTxHash`, printed for the signers to compare with Den's and with their device's. Then it
    /// runs as the Safe runs it, by delegatecall into MultiSendCallOnly, approved by one signer,
    /// from the Safe's own balance.
    function test_Batch_TheSafesTransactionAndItsHash() public {
        _deployAndOnboard();
        (bytes memory payload, uint256 nonce, bytes32 safeTxHash) = _theSafesTransaction();
        console2.log(string.concat("to ", vm.toString(MULTISEND_CALL_ONLY), ", value 0, operation 1 (delegatecall)"));
        console2.log("safeTxGas 0, baseGas 0, gasPrice 0, gasToken and refundReceiver the zero address");
        console2.log(string.concat("nonce ", vm.toString(nonce)));
        console2.log(string.concat("data ", vm.toString(payload)));
        console2.log(string.concat("safeTxHash ", vm.toString(safeTxHash)));
        (, uint256[] memory value,) = _theSafesBatch();
        uint256 total;
        for (uint256 i; i < value.length; ++i) {
            total += value[i];
        }
        // setUp's 10 TRUST taken back, so the Safe pays with what it holds at the fork's block
        if (hadTheGraph) vm.deal(SAFE, SAFE.balance - 10 ether);
        uint256 balance = SAFE.balance;
        address signer = ISafe(SAFE).getOwners()[0];
        // a signature of type 1, approved by the signer who sends the transaction
        bytes memory approval = abi.encodePacked(bytes32(uint256(uint160(signer))), bytes32(0), uint8(1));
        vm.prank(signer, signer);
        bool ok = ISafeTransactions(SAFE)
            .execTransaction(MULTISEND_CALL_ONLY, 0, payload, 1, 0, 0, 0, address(0), payable(address(0)), approval);
        assertTrue(ok, "the Safe's transaction failed");
        assertEq(ISafeTransactions(SAFE).nonce(), nonce + 1, "the Safe's nonce did not move");
        assertEq(SAFE.balance, balance - total, "the Safe paid more than the batch's values");
        bytes32[3] memory links = _theTreesLinks();
        for (uint256 i; i < links.length; ++i) {
            assertGt(vault.getShares(SAFE, links[i], curveId), 0, "the Safe does not hold a link");
        }
        assertEq(V2_PROXY.paused(), pauseV2, "v2's pause is not the batch's");
        ok = _redeemOp(
            owner,
            _asList(_context(_chain1(_link(owner)), _args(QUEST_2))),
            _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE))
        );
        assertTrue(ok, "the own vote failed after the Safe's transaction");
    }

    /// The batch with the pause of v2 (spec ADR 0163, finding G-3): v2 refuses every redemption, and
    /// v3's votes pass.
    function test_Batch_ThePauseOfV2StopsV2Only() public {
        _deployAndOnboard();
        (address[] memory to, uint256[] memory value, bytes[] memory data) = _theSafesBatch(true);
        _sendAsTheSafe(to, value, data);
        assertTrue(V2_PROXY.paused(), "v2 is not paused");
        vm.prank(address(MANAGER));
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        V2_PROXY.beforeHook("", "", ModeCode.wrap(bytes32(0)), "", bytes32(0), owner.va, owner.dm);
        assertFalse(enforcer.paused(), "v3 is paused");
        bool ok = _redeemOp(
            owner,
            _asList(_context(_chain1(_link(owner)), _args(QUEST_2))),
            _asList(_depositExec(owner.wallet, entryOnQuest2, VOTE))
        );
        assertTrue(ok, "v3's own vote failed with v2 paused");
    }

    ////////////////////////////// The links the app signs on v3, voting (spec ADR 0159) //////////////////////////////

    /// The manager link, on the DAO at depth 8, is the owner's own vote on every quest, at any time
    /// and as often as the owner likes: on the second quest, and twice on the first before its
    /// window opens, never marked used. A delegated vote at that moment stops at the window (spec
    /// ADRs 0033, 0128, 0152).
    function test_Launch_TheManagerLinkVotesOnEveryQuestAtAnyTime() public {
        _launch();
        uint256 s = block.timestamp;
        uint256 e = block.timestamp + 7 days;
        _scheduleBy(SAFE, QUEST_1, s, e);
        bytes memory onQuest1 = _argsWith(QUEST_1, s, e);
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain1(_link(owner)), onQuest1, entryOnQuest1);
        _redeemAs(owner.dm, ctx, exec);
        _redeemAs(owner.dm, ctx, exec);
        (ctx, exec) = _vote(_chain1(_link(owner)), _args(QUEST_2), entryOnQuest2);
        _redeemAs(owner.dm, ctx, exec);
        bytes32 managerLink = _hash(_link(owner));
        assertGt(vault.getShares(owner.wallet, entryOnQuest1, curveId), 0, "no shares on the first quest");
        assertGt(vault.getShares(owner.wallet, entryOnQuest2, curveId), 0, "no shares on the second quest");
        assertFalse(enforcer.isUsed(address(MANAGER), managerLink, QUEST_1), "the manager link is used on quest 1");
        assertFalse(enforcer.isUsed(address(MANAGER), managerLink, QUEST_2), "the manager link is used on quest 2");
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        (ctx, exec) = _vote(_chain2(voice, _link(owner)), onQuest1, entryOnQuest1);
        vm.expectRevert(
            abi.encodeWithSelector(QuestVoteEnforcer.OutsideDelegationWindow.selector, QUEST_1, s, e, block.timestamp)
        );
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// A delegation on every quest, at depth 8: the delegate casts the voice once on each quest the
    /// Safe scheduled, and a second time on one quest is refused (spec ADRs 0004, 0159).
    function test_Launch_ADelegationOnEveryQuestVotesOncePerQuest() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        _scheduleBy(SAFE, QUEST_2, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        (bytes[] memory onQuest1, bytes[] memory exec1) =
            _vote(_chain2(voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        (bytes[] memory onQuest2, bytes[] memory exec2) =
            _vote(_chain2(voice, _link(owner)), _args(QUEST_2), entryOnQuest2);
        _redeemAs(delegate.dm, onQuest1, exec1);
        _redeemAs(delegate.dm, onQuest2, exec2);
        bytes32 voiceHash = _hash(voice);
        assertTrue(enforcer.isUsed(address(MANAGER), voiceHash, QUEST_1), "the voice is not used on quest 1");
        assertTrue(enforcer.isUsed(address(MANAGER), voiceHash, QUEST_2), "the voice is not used on quest 2");
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, voiceHash, QUEST_1));
        _redeemAs(delegate.dm, onQuest1, exec1);
    }

    /// A delegation on one quest, at depth 0: the voice counts on that quest only, not on the other
    /// quest, scheduled too, and not on a session filed under it (spec ADRs 0153, 0159).
    function test_Launch_ADelegationOnOneQuestVotesThereOnly() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        _scheduleBy(SAFE, QUEST_2, start, end);
        (bytes32 below, bytes32 entryBelow) =
            _sessionUnder("mainnet-launch-fork-fixture: a session under quest 1", QUEST_1, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, QUEST_1, DEPTH_ONE_QUEST, 1);
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        _redeemAs(delegate.dm, ctx, exec);
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the voice is not used");
        (ctx, exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_2), entryOnQuest2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, QUEST_1));
        _redeemAs(delegate.dm, ctx, exec);
        (ctx, exec) =
            _vote(_chain2(voice, _link(owner)), _argsOnPath(below, _three(QUEST_1, collection, dao)), entryBelow);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.SessionTooDeep.selector, 1, 0));
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// A relay, as the app signs it: the delegate passes a voice on one quest to a third wallet,
    /// which casts it there. Signed wider, on every quest at depth 8, it still counts only where the
    /// voice it passes on counts (spec ADRs 0004, 0153).
    function test_Launch_ARelayVotesWithinTheVoiceItPassesOn() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        _scheduleBy(SAFE, QUEST_2, start, end);
        (bytes32 below, bytes32 entryBelow) =
            _sessionUnder("mainnet-launch-fork-fixture: a session under quest 1", QUEST_1, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, QUEST_1, DEPTH_ONE_QUEST, 1);
        Delegation memory relay = _relayOnTree(delegate, voice, third, QUEST_1, DEPTH_ONE_QUEST, 2);
        Delegation memory wider = _relayOnTree(delegate, voice, third, collection, DEPTH_EVERY_QUEST, 3);
        (bytes[] memory ctx, bytes[] memory exec) =
            _vote(_chain3(relay, voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        _redeemAs(third.dm, ctx, exec);
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(relay), QUEST_1), "the relay is not used");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the voice is not used");
        assertGt(vault.getShares(owner.wallet, entryOnQuest1, curveId), 0, "no shares on the owner");
        assertEq(vault.getShares(third.wallet, entryOnQuest1, curveId), 0, "shares on the third wallet");
        (ctx, exec) = _vote(_chain3(wider, voice, _link(owner)), _args(QUEST_2), entryOnQuest2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, QUEST_1));
        _redeemAs(third.dm, ctx, exec);
        (ctx, exec) = _vote(
            _chain3(wider, voice, _link(owner)), _argsOnPath(below, _three(QUEST_1, collection, dao)), entryBelow
        );
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.SessionTooDeep.selector, 1, 0));
        _redeemAs(third.dm, ctx, exec);
    }

    /// A relay narrower than the voice it passes on: cast on its quest, it uses the voice there, so
    /// the delegate cannot cast it again on that quest (spec ADR 0004); its own terms refuse the
    /// other quest, where the delegate still casts the voice (finding G-4).
    function test_Launch_ARelayUsesTheVoiceAndIsBoundByItsOwnTerms() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        _scheduleBy(SAFE, QUEST_2, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        Delegation memory relay = _relayOnTree(delegate, voice, third, QUEST_1, DEPTH_ONE_QUEST, 2);
        (bytes[] memory ctx, bytes[] memory exec) =
            _vote(_chain3(relay, voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        _redeemAs(third.dm, ctx, exec);
        bytes32 voiceHash = _hash(voice);
        assertTrue(enforcer.isUsed(address(MANAGER), voiceHash, QUEST_1), "the voice is not used");
        (ctx, exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegationAlreadyUsed.selector, voiceHash, QUEST_1));
        _redeemAs(delegate.dm, ctx, exec);
        (ctx, exec) = _vote(_chain3(relay, voice, _link(owner)), _args(QUEST_2), entryOnQuest2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, QUEST_1));
        _redeemAs(third.dm, ctx, exec);
        (ctx, exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_2), entryOnQuest2);
        _redeemAs(delegate.dm, ctx, exec);
        assertTrue(enforcer.isUsed(address(MANAGER), voiceHash, QUEST_2), "the voice is not used on quest 2");
    }

    /// A carrier's vote, as the app sends it: the delegate's browser key submits one user operation
    /// with two contexts and two executions, the delegate's own vote and the voice it carries. Each
    /// deposit lands on its wallet, paid by its voting account; the voice is used, neither manager
    /// link is (spec ADRs 0033, 0129).
    function test_Launch_ACarriersVoteCastsItsOwnVoteAndTheVoiceItCarries() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        bytes[] memory ctx = new bytes[](2);
        bytes[] memory exec = new bytes[](2);
        ctx[0] = _context(_chain1(_link(delegate)), _args(QUEST_1));
        exec[0] = _depositExec(delegate.wallet, entryOnQuest1, VOTE);
        ctx[1] = _context(_chain2(voice, _link(owner)), _args(QUEST_1));
        exec[1] = _depositExec(owner.wallet, entryOnQuest1, VOTE);
        uint256 ownerBudget = owner.va.balance;
        uint256 delegateBudget = delegate.va.balance;
        (bool ok, bytes memory reason) = _redeemOpResult(delegate, ctx, exec);
        if (!ok) console2.logBytes(reason);
        assertTrue(ok, "the carrier's vote failed");
        assertGt(vault.getShares(delegate.wallet, entryOnQuest1, curveId), 0, "no shares on the delegate");
        assertGt(vault.getShares(owner.wallet, entryOnQuest1, curveId), 0, "no shares on the owner");
        assertEq(delegate.va.balance, delegateBudget - VOTE, "the delegate's voting account did not pay its vote");
        assertEq(owner.va.balance, ownerBudget - VOTE, "the owner's voting account did not pay the voice");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(voice), QUEST_1), "the voice is not used");
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(_link(owner)), QUEST_1), "the owner's link is used");
        assertFalse(enforcer.isUsed(address(MANAGER), _hash(_link(delegate)), QUEST_1), "the delegate's link is used");
    }

    /// The window to the second, with the settings the deployment pinned: a delegated vote counts
    /// from `start + DELEGATE_OPENS` to `end - DELEGATE_CLOSES`, both included, and not one second
    /// outside; the owner's own vote counts outside it (spec ADRs 0001, 0002, 0160).
    function test_Launch_TheWindowToTheSecond() public {
        _launch();
        uint256 opens = enforcer.DELEGATE_OPENS();
        uint256 closes = enforcer.DELEGATE_CLOSES();
        uint256 now_ = block.timestamp;
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        _voteAround(voice, "mainnet-launch-fork-fixture: opens now", now_ - opens, now_ + 10 days, true);
        _voteAround(voice, "mainnet-launch-fork-fixture: opens in a second", now_ - opens + 1, now_ + 10 days, false);
        _voteAround(voice, "mainnet-launch-fork-fixture: closes now", now_ - 10 days, now_ + closes, true);
        _voteAround(voice, "mainnet-launch-fork-fixture: closed a second ago", now_ - 10 days, now_ + closes - 1, false);
    }

    /// A session under the quests that the Safe schedules from `s` to `e`: the voice counts there
    /// when `isOpen`, and the owner's own vote counts either way.
    function _voteAround(Delegation memory voice, string memory name, uint256 s, uint256 e, bool isOpen) internal {
        (bytes32 session, bytes32 entryOnSession) = _sessionUnder(name, collection, s, e);
        bytes memory args = _argsWith(session, s, e);
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain2(voice, _link(owner)), args, entryOnSession);
        if (!isOpen) {
            vm.expectRevert(
                abi.encodeWithSelector(
                    QuestVoteEnforcer.OutsideDelegationWindow.selector, session, s, e, block.timestamp
                )
            );
        }
        _redeemAs(delegate.dm, ctx, exec);
        assertEq(enforcer.isUsed(address(MANAGER), _hash(voice), session), isOpen, name);
        (ctx, exec) = _vote(_chain1(_link(owner)), args, entryOnSession);
        _redeemAs(owner.dm, ctx, exec);
        assertGt(vault.getShares(owner.wallet, entryOnSession, curveId), 0, name);
    }

    /// A domain the Safe files under the DAO after the deployment, as another area of the DAO would
    /// be: a delegation on it counts on its sessions, one on the quests does not, and the owner's
    /// manager link, on the DAO, counts there with no new signature (spec ADRs 0150, 0152, 0155).
    function test_Launch_ADomainAddedAfterTheDeploymentTakesVotes() public {
        _launch();
        bytes32 domain = _atom(fixtures, "mainnet-launch-fork-fixture: a domain beside the quests");
        _linkBy(SAFE, domain, enforcer.IS_DOMAIN_OF_ID(), dao);
        (bytes32 session, bytes32 entryOnSession) =
            _sessionUnder("mainnet-launch-fork-fixture: a session of that domain", domain, start, end);
        bytes memory args = _argsOnPath(session, _two(domain, dao));
        Delegation memory onTheDomain = _delegateOnTree(owner, delegate, domain, DEPTH_EVERY_QUEST, 1);
        Delegation memory onTheQuests = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 2);
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain2(onTheDomain, _link(owner)), args, entryOnSession);
        _redeemAs(delegate.dm, ctx, exec);
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(onTheDomain), session), "the voice is not used");
        (ctx, exec) = _vote(_chain1(_link(owner)), args, entryOnSession);
        _redeemAs(owner.dm, ctx, exec);
        (ctx, exec) = _vote(_chain2(onTheQuests, _link(owner)), args, entryOnSession);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DomainNotOnPath.selector, collection));
        _redeemAs(delegate.dm, ctx, exec);
    }

    /// The delegate revokes everything by disabling its manager link: the voice it carries stops,
    /// cast by the delegate or by the third wallet it passed it on to, though no delegation of their
    /// chain is disabled (spec ADR 0039).
    function test_Launch_RevertWhen_TheDelegateDisabledItsManagerLink() public {
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        _scheduleBy(SAFE, QUEST_2, start, end);
        Delegation memory voice = _delegateOnTree(owner, delegate, collection, DEPTH_EVERY_QUEST, 1);
        Delegation memory relay = _relayOnTree(delegate, voice, third, collection, DEPTH_EVERY_QUEST, 2);
        (bytes[] memory ctx, bytes[] memory exec) =
            _vote(_chain3(relay, voice, _link(owner)), _args(QUEST_1), entryOnQuest1);
        _redeemAs(third.dm, ctx, exec);
        bytes memory disable = abi.encodeCall(DeleGatorCore.disableDelegation, (_link(delegate)));
        assertTrue(_op(delegate.va, delegate.pk, disable, delegate.wallet), "the manager link was not disabled");
        bytes32 disabled = _hash(_link(delegate));
        assertTrue(MANAGER.disabledDelegations(disabled), "the manager link is not disabled");
        (ctx, exec) = _vote(_chain3(relay, voice, _link(owner)), _args(QUEST_2), entryOnQuest2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, disabled));
        _redeemAs(third.dm, ctx, exec);
        (ctx, exec) = _vote(_chain2(voice, _link(owner)), _args(QUEST_2), entryOnQuest2);
        vm.expectRevert(abi.encodeWithSelector(QuestVoteEnforcer.DelegateLinkDisabled.selector, disabled));
        _redeemAs(delegate.dm, ctx, exec);
    }

    ////////////////////////////// A vote's gas on a quest and on the deepest path //////////////////////////////

    /// A vote on a quest of the launch, two hops below the DAO, fits the gas the app gives it: the
    /// owner's own, the delegate's cast of the voice, the third wallet's cast of the relay, and two
    /// relayed voices in one user operation. Each call of the test runs as its own transaction, so
    /// the first read of an account or a slot costs what it costs on chain.
    /// forge-config: default.isolate = true
    function test_Launch_AVoteOnAQuestFitsTheGasTheAppGivesIt() public {
        if (_isACoverageBuild()) return;
        _launch();
        _scheduleBy(SAFE, QUEST_1, start, end);
        _assertTheVotesFitTheAppsGas("2 hops", QUEST_1, _args(QUEST_1), entryOnQuest1);
    }

    /// So does a vote on the deepest path the enforcer takes, eight hops below the DAO: each link of
    /// a chain walks the eight hops, four reads of the vault each, and a delegated link reads the
    /// window too.
    /// forge-config: default.isolate = true
    function test_Launch_AVoteOnTheDeepestPathFitsTheGasTheAppGivesIt() public {
        if (_isACoverageBuild()) return;
        _launch();
        (bytes32 session, bytes32 entryOnSession, bytes32[] memory path) = _deepestSession();
        assertEq(path.length, enforcer.MAX_PATH_HOPS(), "the path is not the deepest");
        _assertTheVotesFitTheAppsGas("8 hops", session, _argsOnPath(session, path), entryOnSession);
    }

    /// A coverage build is not the code a deployment runs: its gas says nothing of a vote's, so the
    /// gas tests skip there.
    function _isACoverageBuild() internal returns (bool isCoverage) {
        isCoverage = vm.isContext(VmSafe.ForgeContext.Coverage);
        if (isCoverage) vm.skip(true, "a coverage build's gas is not a deployment's");
    }

    /// A session as deep as `MAX_PATH_HOPS` allows: domains the Safe files one under the other below
    /// the quests, then the session under the last, scheduled for the launch's window. `path` names
    /// every domain from the session up to the DAO.
    function _deepestSession() internal returns (bytes32 session, bytes32 entryOnSession, bytes32[] memory path) {
        uint256 hops = enforcer.MAX_PATH_HOPS();
        bytes32 subdomainOf = enforcer.SUBDOMAIN_OF_ID();
        path = new bytes32[](hops);
        path[hops - 1] = dao;
        path[hops - 2] = collection;
        for (uint256 i = hops - 2; i > 0; --i) {
            path[i - 1] =
                _atom(fixtures, string.concat("mainnet-launch-fork-fixture: a domain at level ", vm.toString(i)));
            _linkBy(SAFE, path[i - 1], subdomainOf, path[i]);
        }
        (session, entryOnSession) =
            _sessionUnder("mainnet-launch-fork-fixture: the deepest session", path[0], start, end);
    }

    /// The votes on `session`, each a user operation of its redeemer's key. The least call gas each
    /// passes under is logged, and is at most the app's.
    function _assertTheVotesFitTheAppsGas(
        string memory shape,
        bytes32 session,
        bytes memory args,
        bytes32 entryOnSession
    ) internal {
        Delegation[] memory relayed = _relayedChain(owner, 1);
        (bytes[] memory ctx, bytes[] memory exec) = _vote(_chain1(_link(owner)), args, entryOnSession);
        _assertFitsTheAppsGas(string.concat(shape, ", the own vote, 1 link"), owner, ctx, exec);
        (ctx, exec) = _vote(_chain2(relayed[1], relayed[2]), args, entryOnSession);
        _assertFitsTheAppsGas(string.concat(shape, ", a delegated vote, 2 links"), delegate, ctx, exec);
        (ctx, exec) = _vote(relayed, args, entryOnSession);
        _assertFitsTheAppsGas(string.concat(shape, ", a relayed vote, 3 links"), third, ctx, exec);
        _assertTwoRelayedVoicesFitTheAppsGas(shape, session, args, entryOnSession);
    }

    /// Two relayed voices in one user operation, the owner's and a second owner's, three links each:
    /// their least call gas is at most the app's for two chains. They are then cast under the app's
    /// limits: both owners gain the shares, and both relays are used.
    function _assertTwoRelayedVoicesFitTheAppsGas(
        string memory shape,
        bytes32 session,
        bytes memory args,
        bytes32 entryOnSession
    ) internal {
        _onboard(other, "mainnetOther");
        Delegation[] memory owners = _relayedChain(owner, 1);
        Delegation[] memory others = _relayedChain(other, 3);
        bytes[] memory ctx = new bytes[](2);
        ctx[0] = _context(owners, args);
        ctx[1] = _context(others, args);
        bytes[] memory exec = new bytes[](2);
        exec[0] = _depositExec(owner.wallet, entryOnSession, VOTE);
        exec[1] = _depositExec(other.wallet, entryOnSession, VOTE);
        _assertFitsTheAppsGas(string.concat(shape, ", two relayed voices, 3 links each"), third, ctx, exec);

        (bool success, bytes memory reason) = _redeemOpUnder(third, ctx, exec, _appGasLimits(2));
        if (!success) console2.logBytes(reason);
        assertTrue(success, "the relayed voices failed under the app's limits");
        assertGt(vault.getShares(owner.wallet, entryOnSession, curveId), 0, "no shares on the owner");
        assertGt(vault.getShares(other.wallet, entryOnSession, curveId), 0, "no shares on the second owner");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(owners[0]), session), "the owner's relay is not used");
        assertTrue(enforcer.isUsed(address(MANAGER), _hash(others[0]), session), "the second relay is not used");
    }

    /// The chain the third wallet redeems for `from`, leaf first: the delegate's relay of `from`'s
    /// voice, that voice, on every quest, and `from`'s manager link. `salt` and `salt + 1` are used.
    function _relayedChain(User storage from, uint256 salt) internal view returns (Delegation[] memory) {
        Delegation memory voice = _delegateOnTree(from, delegate, collection, DEPTH_EVERY_QUEST, salt);
        Delegation memory relay = _relayOnTree(delegate, voice, third, collection, DEPTH_EVERY_QUEST, salt + 1);
        return _chain3(relay, voice, _link(from));
    }

    function _assertFitsTheAppsGas(string memory vote, User storage u, bytes[] memory ctx, bytes[] memory exec)
        internal
    {
        uint256 least = _leastCallGas(u, ctx, exec);
        uint256 given = APP_CALL_GAS_BASE + APP_CALL_GAS_PER_CHAIN * ctx.length;
        console2.log(string.concat("least call gas, ", vote, ": ", vm.toString(least), " of ", vm.toString(given)));
        assertLe(least, given, string.concat(vote, " needs more call gas than the app gives"));
    }

    /// The limits the app sends with a vote of `chains` chains, packed as `_opUnder` takes them.
    function _appGasLimits(uint256 chains) internal pure returns (uint256) {
        return (APP_VERIFICATION_GAS << 128) | (APP_CALL_GAS_BASE + APP_CALL_GAS_PER_CHAIN * chains);
    }

    /// The least call gas limit, to `CALL_GAS_STEP`, under which `u`'s key casts the vote in a user
    /// operation: halved between a limit that fails and one that passes. What a limit must cover is
    /// more than the gas the call uses, since each nested call keeps a 64th of what is left.
    function _leastCallGas(User storage u, bytes[] memory ctx, bytes[] memory exec) internal returns (uint256 passes) {
        uint256 fails;
        passes = CALL_GAS_CEILING;
        assertTrue(_passesUnder(u, ctx, exec, passes), "the vote fails under the search's ceiling");
        while (passes - fails > CALL_GAS_STEP) {
            uint256 middle = (fails + passes) / 2;
            if (_passesUnder(u, ctx, exec, middle)) passes = middle;
            else fails = middle;
        }
    }

    /// Whether the vote passes under `callGas`, on a copy of the fork: the state is put back after.
    function _passesUnder(User storage u, bytes[] memory ctx, bytes[] memory exec, uint256 callGas)
        internal
        returns (bool success)
    {
        uint256 state = vm.snapshotState();
        (success,) = _redeemOpUnder(u, ctx, exec, (APP_VERIFICATION_GAS << 128) | callGas);
        vm.revertToStateAndDelete(state);
    }
}
