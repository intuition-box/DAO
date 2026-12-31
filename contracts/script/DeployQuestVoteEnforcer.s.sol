// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Script, console2} from "forge-std/Script.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";

import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";

/// @notice The views of a Safe 1.3.0, the DAO's (spec ADR 0131), the script reads on mainnet.
interface ISafe {
    /// @notice The number of signatures a Safe transaction needs.
    /// @return threshold The Safe's threshold.
    function getThreshold() external view returns (uint256 threshold);

    /// @notice The Safe's signers, which Safe calls its owners. A Safe never lists one twice.
    /// @return owners The signers' addresses.
    function getOwners() external view returns (address[] memory owners);

    /// @notice A page of the modules enabled on the Safe; each executes through it with no signature.
    /// @param start `address(0x1)` for the first page, else the module to start after.
    /// @param pageSize The most modules to return.
    /// @return array The page's modules.
    /// @return next Where the next page starts, `address(0x1)` at the end.
    function getModulesPaginated(address start, uint256 pageSize)
        external
        view
        returns (address[] memory array, address next);
}

/// @notice Deploys `QuestVoteEnforcer` behind its proxy and its Timelock (spec ADRs 0005, 0008,
///         0110, 0119), in three transactions: the implementation; a `TimelockController` whose
///         delay starts at 0 (spec ADR 0132), whose only proposer, canceller and executor is the
///         DAO's Safe and which administers itself; then the ERC-1967 proxy, whose deployment runs
///         `initialize`, so nobody can initialize it first. The Safe is also the pauser, and the
///         owner who keeps the admin list (spec ADR 0133). The account the command line connects
///         signs the three transactions and holds no role afterwards (spec ADR 0138). On 1155 every
///         setting is a constant of this script, the Safe the only admin (spec ADRs 0139, 0140), and
///         the environment gives the chain id alone; on another chain every address and term id
///         comes from the environment (`contracts/.env.example`). A missing variable or a failed
///         guard stops the script before anything is broadcast, since forge simulates every
///         transaction first. The seven terms must already exist on the vault: no id is invented
///         here. The offsets (spec ADR 0008), the delay (spec ADR 0132) and the DelegationManager
///         (spec ADR 0122) are the same on every chain, so they are constants, not inputs.
contract DeployQuestVoteEnforcer is Script {
    /// @notice The contracts one deployment creates.
    /// @param enforcer The proxy, typed as the enforcer: the address every delegation names.
    /// @param implementation The implementation the proxy points to.
    /// @param timelock The only account that may upgrade the proxy.
    struct Deployment {
        QuestVoteEnforcer enforcer;
        QuestVoteEnforcer implementation;
        TimelockController timelock;
    }

    /// @notice The EVM's chain id is not `EXPECTED_CHAIN_ID`, or on a fork not the RPC's chain id,
    ///         which forge signs for.
    error WrongChain(uint256 expected, uint256 actual);
    /// @notice `MULTIVAULT_ADDRESS`, the DelegationManager, or `SAFE_ADDRESS` on mainnet, holds no
    ///         code on this chain.
    error NoCodeAt(address account);
    /// @notice Two deployment term ids are the same term (spec ADR 0199).
    /// @param first The earlier of the two settings in the order of `Config`, by its variable.
    /// @param second The later one, by its variable.
    /// @param termId The id both carry.
    error SameTermId(string first, string second, bytes32 termId);
    /// @notice A deployment term id is not a created atom on the vault.
    error NotAnAtom(string name, bytes32 termId);
    /// @notice A deployment term id is not a created triple on the vault (an atom, a counter-triple
    ///         or an unknown id).
    error NotATriple(string name, bytes32 termId);
    /// @notice `SAFE_ADDRESS` on mainnet is a wallet upgraded with EIP-7702, whatever its delegate
    ///         answers, or holds code that does not answer `getThreshold()` as a Safe does.
    error NotASafe(address account);
    /// @notice The Safe on mainnet has other signers than the three the script pins (spec ADR 0131).
    error SafeSignersDiffer(address safe, address[] expected, address[] signers);
    /// @notice The Safe on mainnet has a module enabled, which acts through it with no signature.
    error SafeHasModule(address safe, address module);
    /// @notice On mainnet a setting is not the value the script pins (spec ADR 0140).
    /// @param name The setting, by the variable that gives it on another chain.
    error NotTheMainnetValue(string name);

    /// @notice `DELEGATE_OPENS` on every chain (spec ADR 0008).
    uint64 public constant DELEGATE_OPENS = 3 days;
    /// @notice `DELEGATE_CLOSES` on every chain (spec ADR 0008).
    uint64 public constant DELEGATE_CLOSES = 1 days;
    /// @notice The Timelock's delay at the launch, on every chain: 0, so an upgrade lands as soon as
    ///         the Safe executes it, until the Safe raises the delay to 7 days with the two
    ///         transactions `RaiseUpgradeDelay` prints once no operation is pending (spec ADRs
    ///         0132, 0141).
    uint256 public constant UPGRADE_DELAY = 0;
    /// @notice The Delegation Framework v1.3.0 DelegationManager, the only caller of the enforcer's
    ///         hook (spec ADR 0122), at its canonical CREATE2 address on 13579 and 1155.
    address public constant DELEGATION_MANAGER = 0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3;
    /// @notice Intuition mainnet, where every setting is pinned (spec ADR 0140) and the Safe must be
    ///         a deployed Safe (spec ADR 0119).
    uint256 public constant MAINNET_CHAIN_ID = 1155;
    /// @notice The MultiVault v1.1.0 on 1155, the one the app and the indexer read.
    address public constant MAINNET_MULTIVAULT = 0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e;
    /// @notice The DAO's Safe 1.3.0 on 1155 (spec ADR 0131): the owner, the pauser, the Timelock's
    ///         proposer, canceller and executor, and the only admin (spec ADR 0139).
    address public constant MAINNET_SAFE = 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658;
    /// @notice `(DAO, of, intuition.box)`, the DAO level of a delegation's domain (spec ADRs 0112,
    ///         0134): the vault's `calculateTripleId` of the `DAO` atom, the `of` atom the graph
    ///         script pins and `intuition.box`, read on 1155 at block 12848864. The Safe's graph
    ///         batch creates it (spec ADR 0138).
    bytes32 public constant MAINNET_DAO_ID = 0x4fc0ee92eced8378da061ab16b75a89e2de5d801b1978ca809eaedb700d0c6e4;
    /// @notice The quests level, the `Intuition.box Quest` atom (spec ADR 0123).
    bytes32 public constant MAINNET_COLLECTION_ID = 0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c;
    /// @notice The `best of` atom, the same id as on 13579 (spec ADR 0008), read on 1155.
    bytes32 public constant MAINNET_BEST_OF_ID = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    /// @notice The `is subdomain of` atom (spec ADR 0134): the vault's `calculateAtomId` of the data
    ///         the graph script pins, read on 1155 at block 12848864. The Safe's graph batch creates it.
    bytes32 public constant MAINNET_SUBDOMAIN_OF_ID =
        0x8231a9d7296bb8d87902636a5e32730edabcb8c0855bed88577b1a8f18702eea;
    /// @notice The `is domain of` atom, the tree's top predicate (spec ADRs 0134, 0150), which
    ///         `initialize` takes (spec ADR 0166): the vault's `calculateAtomId` of the data the graph
    ///         script pins, read on 1155 on 2026-12-23. The Safe's graph batch created it.
    bytes32 public constant MAINNET_IS_DOMAIN_OF_ID =
        0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83;
    /// @notice The `starts_on` atom, the same id as on 13579 (spec ADR 0008), read on 1155.
    bytes32 public constant MAINNET_STARTS_ON_ID = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    /// @notice The `ends_on` atom, the same id as on 13579 (spec ADR 0008), read on 1155.
    bytes32 public constant MAINNET_ENDS_ON_ID = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;
    /// @dev The Safe's three signers (spec ADR 0131), read with `getOwners` on 1155 at block
    ///      12848864: wieedze.trust, saulo.trust and zet.trust.
    address private constant MAINNET_SAFE_SIGNER_1 = 0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551;
    address private constant MAINNET_SAFE_SIGNER_2 = 0xF3c0ce43A91648bcb17465a325031Ddf90294109;
    address private constant MAINNET_SAFE_SIGNER_3 = 0x25d5C9DbC1E12163B973261A08739927E4F72BA8;
    /// @dev Safe's `SENTINEL_MODULES`: a page of modules starting there is the first.
    address private constant SENTINEL_MODULES = address(0x1);
    /// @dev Where a Safe 1.3.0 keeps its singleton (slot 0), its guard
    ///      (`keccak256("guard_manager.guard.address")`) and its fallback handler
    ///      (`keccak256("fallback_manager.handler.address")`), read on the DAO's Safe on 2026-12-22.
    bytes32 private constant SINGLETON_SLOT = bytes32(0);
    bytes32 private constant GUARD_SLOT = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;
    bytes32 private constant FALLBACK_HANDLER_SLOT = 0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5;
    /// @dev `getVaultType` of a triple, as opposed to an atom (0) or a counter-triple (2).
    uint8 private constant VAULT_TYPE_TRIPLE = 1;

    /// @notice Deploys the implementation, the Timelock and the proxy as the account that runs the
    ///         script (`--sender`, signing with `--browser`): on 1155 with the pinned settings, on
    ///         another chain with the environment's.
    /// @return deployment The contracts deployed.
    function run() external returns (Deployment memory deployment) {
        // vm.env* reverts when a variable is unset: the loud failure security.md asks for.
        uint256 expectedChainId = vm.envUint("EXPECTED_CHAIN_ID");
        if (expectedChainId == MAINNET_CHAIN_ID) {
            return deploy(msg.sender, expectedChainId, mainnetConfig(), MAINNET_SAFE, _mainnetAdmins());
        }
        QuestVoteEnforcer.Config memory config = QuestVoteEnforcer.Config({
            multiVault: IMultiVault(vm.envAddress("MULTIVAULT_ADDRESS")),
            delegationManager: IDelegationManager(DELEGATION_MANAGER),
            daoId: vm.envBytes32("DAO_TERM_ID"),
            collectionId: vm.envBytes32("COLLECTION_TERM_ID"),
            bestOfId: vm.envBytes32("BEST_OF_TERM_ID"),
            subdomainOfId: vm.envBytes32("SUBDOMAIN_OF_TERM_ID"),
            isDomainOfId: vm.envBytes32("IS_DOMAIN_OF_TERM_ID"),
            startsOnId: vm.envBytes32("STARTS_ON_TERM_ID"),
            endsOnId: vm.envBytes32("ENDS_ON_TERM_ID"),
            delegateOpens: DELEGATE_OPENS,
            delegateCloses: DELEGATE_CLOSES
        });
        deployment = deploy(
            msg.sender,
            expectedChainId,
            config,
            vm.envAddress("SAFE_ADDRESS"),
            vm.envAddress("QUEST_ADMIN_ADDRESSES", ",")
        );
    }

    /// @notice Checks the parameters, on 1155 against the pinned settings, then against the chain,
    ///         and deploys the implementation, the Timelock and the initialized proxy.
    /// @param deployer The account that signs the three transactions; it holds no role afterwards.
    /// @param expectedChainId The chain the deployment must land on (13579 or 1155).
    /// @param config The enforcer's settings: on 1155 exactly `mainnetConfig()` (`run` sets the
    ///        offsets and the DelegationManager to the constants on every chain).
    /// @param safe The DAO's Safe: the enforcer's owner, who keeps the admin list (spec ADR 0133), the
    ///        Timelock's proposer, canceller and executor, and the pauser. On mainnet
    ///        `MAINNET_SAFE`, whose signers must be the three pinned and which has no module, at any
    ///        threshold (spec ADR 0131); on testnet, which has no Safe, a test wallet (spec ADR 0110).
    /// @param admins The quest admin wallets listed from the start: on mainnet the Safe alone (spec
    ///        ADR 0139).
    /// @return deployment The contracts deployed.
    function deploy(
        address deployer,
        uint256 expectedChainId,
        QuestVoteEnforcer.Config memory config,
        address safe,
        address[] memory admins
    ) public returns (Deployment memory deployment) {
        // `--chain`, `--chain-id`, FOUNDRY_CHAIN_ID and foundry.toml's `chain_id` set the EVM's chain
        // id, which the pins read, while forge signs for the RPC's chain: on a fork, the only way to
        // a broadcast, the two must be the same, or a run against 1155 could skip the pins.
        try vm.activeFork() returns (uint256) {
            uint256 rpcChainId = _rpcChainId();
            if (rpcChainId != block.chainid) revert WrongChain(rpcChainId, block.chainid);
        } catch {
            // No fork: a test without an RPC, which nothing can broadcast to.
        }
        if (block.chainid != expectedChainId) revert WrongChain(expectedChainId, block.chainid);
        // Before any read of the chain, so a wrong setting is named for what it is.
        if (block.chainid == MAINNET_CHAIN_ID) _checkMainnetSettings(config, safe, admins);
        // `initialize` accepts one id twice, and the enforcer tells its claims apart by their
        // predicate alone (spec ADR 0199).
        _checkDistinctTermIds(config);
        IMultiVault vault = config.multiVault;
        if (address(vault).code.length == 0) revert NoCodeAt(address(vault));
        // `isAtom` also refuses triple ids and unknown ids.
        if (!vault.isAtom(config.collectionId)) revert NotAnAtom("COLLECTION_TERM_ID", config.collectionId);
        if (!vault.isAtom(config.bestOfId)) revert NotAnAtom("BEST_OF_TERM_ID", config.bestOfId);
        if (!vault.isAtom(config.subdomainOfId)) revert NotAnAtom("SUBDOMAIN_OF_TERM_ID", config.subdomainOfId);
        if (!vault.isAtom(config.isDomainOfId)) revert NotAnAtom("IS_DOMAIN_OF_TERM_ID", config.isDomainOfId);
        if (!vault.isAtom(config.startsOnId)) revert NotAnAtom("STARTS_ON_TERM_ID", config.startsOnId);
        if (!vault.isAtom(config.endsOnId)) revert NotAnAtom("ENDS_ON_TERM_ID", config.endsOnId);
        // `getVaultType` reverts on an unknown id, so it is read only once the term exists.
        if (!vault.isTermCreated(config.daoId) || vault.getVaultType(config.daoId) != VAULT_TYPE_TRIPLE) {
            revert NotATriple("DAO_TERM_ID", config.daoId);
        }
        // Without the framework on this chain, the enforcer would refuse every vote (spec ADR 0122).
        address manager = address(config.delegationManager);
        if (manager.code.length == 0) revert NoCodeAt(manager);
        // A typo, a wallet, another Safe or a module would hand the admin list, the upgrades and the
        // pause to someone else. Testnet has no Safe contracts (spec ADR 0110).
        if (block.chainid == MAINNET_CHAIN_ID) _checkSafe(safe, mainnetSafeSigners());

        address[] memory safes = new address[](1);
        safes[0] = safe;
        vm.startBroadcast(deployer);
        deployment.implementation = new QuestVoteEnforcer();
        // No admin: the Timelock alone grants roles and changes its delay, through its own delay.
        deployment.timelock = new TimelockController(UPGRADE_DELAY, safes, safes, address(0));
        bytes memory initData =
            abi.encodeCall(QuestVoteEnforcer.initialize, (config, safe, address(deployment.timelock), safe, admins));
        deployment.enforcer =
            QuestVoteEnforcer(address(new ERC1967Proxy(address(deployment.implementation), initData)));
        vm.stopBroadcast();

        console2.log("chain id", block.chainid);
        if (block.chainid == MAINNET_CHAIN_ID) console2.log("settings: pinned for 1155 in the script");
        console2.log("deployer (holds no role)", deployer);
        console2.log("QuestVoteEnforcer (proxy)", address(deployment.enforcer));
        console2.log("implementation", address(deployment.implementation));
        console2.log("TimelockController", address(deployment.timelock));
        console2.log("upgrade delay (s)", UPGRADE_DELAY);
        console2.log("Safe (proposer, canceller, executor)", safe);
        if (block.chainid == MAINNET_CHAIN_ID) {
            console2.log("Safe threshold", ISafe(safe).getThreshold());
            address[] memory signers = ISafe(safe).getOwners();
            for (uint256 i; i < signers.length; ++i) {
                console2.log("Safe signer", signers[i]);
            }
            console2.log("Safe modules: none");
            console2.log("Safe singleton", _addressAt(safe, SINGLETON_SLOT));
            console2.log("Safe guard", _addressAt(safe, GUARD_SLOT));
            console2.log("Safe fallback handler", _addressAt(safe, FALLBACK_HANDLER_SLOT));
        }
        console2.log("pauser", deployment.enforcer.pauser());
        console2.log("DAO id");
        console2.logBytes32(deployment.enforcer.DAO_ID());
        console2.log("is subdomain of id");
        console2.logBytes32(deployment.enforcer.SUBDOMAIN_OF_ID());
        console2.log("is domain of id");
        console2.logBytes32(deployment.enforcer.IS_DOMAIN_OF_ID());
        console2.log("MultiVault", address(vault));
        console2.log("DelegationManager", address(deployment.enforcer.DELEGATION_MANAGER()));
        console2.log("owner (keeps the admin list)", deployment.enforcer.owner());
        for (uint256 i; i < admins.length; ++i) {
            console2.log("admin", admins[i]);
        }
    }

    /// @notice The settings the enforcer takes on 1155 (spec ADR 0140).
    /// @return config The MultiVault, the DelegationManager, the seven term ids and the offsets.
    function mainnetConfig() public pure returns (QuestVoteEnforcer.Config memory config) {
        config = QuestVoteEnforcer.Config({
            multiVault: IMultiVault(MAINNET_MULTIVAULT),
            delegationManager: IDelegationManager(DELEGATION_MANAGER),
            daoId: MAINNET_DAO_ID,
            collectionId: MAINNET_COLLECTION_ID,
            bestOfId: MAINNET_BEST_OF_ID,
            subdomainOfId: MAINNET_SUBDOMAIN_OF_ID,
            isDomainOfId: MAINNET_IS_DOMAIN_OF_ID,
            startsOnId: MAINNET_STARTS_ON_ID,
            endsOnId: MAINNET_ENDS_ON_ID,
            delegateOpens: DELEGATE_OPENS,
            delegateCloses: DELEGATE_CLOSES
        });
    }

    /// @notice The signers the Safe on 1155 must have, in the order its `getOwners` lists them.
    /// @return signers wieedze.trust, saulo.trust and zet.trust (spec ADR 0131).
    function mainnetSafeSigners() public pure returns (address[] memory signers) {
        signers = new address[](3);
        signers[0] = MAINNET_SAFE_SIGNER_1;
        signers[1] = MAINNET_SAFE_SIGNER_2;
        signers[2] = MAINNET_SAFE_SIGNER_3;
    }

    /// @dev The admin list on 1155: the Safe alone (spec ADR 0139).
    function _mainnetAdmins() private pure returns (address[] memory admins) {
        admins = new address[](1);
        admins[0] = MAINNET_SAFE;
    }

    /// @dev Each setting against its pin, in the order of `Config`, then the Safe and the admins.
    function _checkMainnetSettings(QuestVoteEnforcer.Config memory config, address safe, address[] memory admins)
        private
        pure
    {
        QuestVoteEnforcer.Config memory pinned = mainnetConfig();
        if (address(config.multiVault) != address(pinned.multiVault)) revert NotTheMainnetValue("MULTIVAULT_ADDRESS");
        if (address(config.delegationManager) != address(pinned.delegationManager)) {
            revert NotTheMainnetValue("DELEGATION_MANAGER");
        }
        if (config.daoId != pinned.daoId) revert NotTheMainnetValue("DAO_TERM_ID");
        if (config.collectionId != pinned.collectionId) revert NotTheMainnetValue("COLLECTION_TERM_ID");
        if (config.bestOfId != pinned.bestOfId) revert NotTheMainnetValue("BEST_OF_TERM_ID");
        if (config.subdomainOfId != pinned.subdomainOfId) revert NotTheMainnetValue("SUBDOMAIN_OF_TERM_ID");
        if (config.isDomainOfId != pinned.isDomainOfId) revert NotTheMainnetValue("IS_DOMAIN_OF_TERM_ID");
        if (config.startsOnId != pinned.startsOnId) revert NotTheMainnetValue("STARTS_ON_TERM_ID");
        if (config.endsOnId != pinned.endsOnId) revert NotTheMainnetValue("ENDS_ON_TERM_ID");
        if (config.delegateOpens != pinned.delegateOpens) revert NotTheMainnetValue("DELEGATE_OPENS");
        if (config.delegateCloses != pinned.delegateCloses) revert NotTheMainnetValue("DELEGATE_CLOSES");
        if (safe != MAINNET_SAFE) revert NotTheMainnetValue("SAFE_ADDRESS");
        if (admins.length != 1 || admins[0] != MAINNET_SAFE) revert NotTheMainnetValue("QUEST_ADMIN_ADDRESSES");
    }

    /// @dev The seven term ids two by two, in the order of `Config`: 21 comparisons. With one id for
    ///      two predicates, the claims the enforcer reads under each are one triple, so shares an
    ///      admin holds for one reason count for the other (SECURITY_REVIEW P-1).
    function _checkDistinctTermIds(QuestVoteEnforcer.Config memory config) private pure {
        string[7] memory names = [
            string("DAO_TERM_ID"),
            "COLLECTION_TERM_ID",
            "BEST_OF_TERM_ID",
            "SUBDOMAIN_OF_TERM_ID",
            "IS_DOMAIN_OF_TERM_ID",
            "STARTS_ON_TERM_ID",
            "ENDS_ON_TERM_ID"
        ];
        bytes32[7] memory ids = [
            config.daoId,
            config.collectionId,
            config.bestOfId,
            config.subdomainOfId,
            config.isDomainOfId,
            config.startsOnId,
            config.endsOnId
        ];
        for (uint256 i; i < ids.length; ++i) {
            for (uint256 j = i + 1; j < ids.length; ++j) {
                if (ids[i] == ids[j]) revert SameTermId(names[i], names[j], ids[i]);
            }
        }
    }

    /// @dev Code alone does not make a Safe: a wallet upgraded with EIP-7702 has code too, its
    ///      delegation designator (`0xef0100` and the delegate's address, 23 bytes), and its own key
    ///      still signs alone whatever the delegate answers. The threshold is read with a low-level
    ///      call, so an account whose code answers nothing, or not one word, is refused with
    ///      `NotASafe` instead of reverting in the decoder. Then the signers must be `expected`,
    ///      whatever the threshold (spec ADR 0131), and no module may be enabled: a module
    ///      executes through the Safe with no signature (SECURITY_REVIEW F-1).
    function _checkSafe(address safe, address[] memory expected) private view {
        bytes memory code = safe.code;
        if (code.length == 0) revert NoCodeAt(safe);
        if (code.length == 23 && code[0] == 0xef && code[1] == 0x01 && code[2] == 0x00) revert NotASafe(safe);
        (bool answered, bytes memory answer) = safe.staticcall(abi.encodeCall(ISafe.getThreshold, ()));
        if (!answered || answer.length != 32) revert NotASafe(safe);
        address[] memory signers = ISafe(safe).getOwners();
        if (!_sameSigners(signers, expected)) revert SafeSignersDiffer(safe, expected, signers);
        (address[] memory modules,) = ISafe(safe).getModulesPaginated(SENTINEL_MODULES, 1);
        if (modules.length != 0) revert SafeHasModule(safe, modules[0]);
    }

    /// @dev True when `expected` names exactly the Safe's signers, in any order. A Safe never lists
    ///      a signer twice, so with equal lengths, every signer found in `expected` means the same
    ///      accounts, each once; a duplicate in `expected` leaves a signer unfound.
    function _sameSigners(address[] memory signers, address[] memory expected) private pure returns (bool) {
        if (signers.length != expected.length) return false;
        for (uint256 i; i < signers.length; ++i) {
            bool found;
            for (uint256 j; j < expected.length && !found; ++j) {
                found = signers[i] == expected[j];
            }
            if (!found) return false;
        }
        return true;
    }

    /// @dev The chain id the fork's RPC answers, which `vm.rpc` returns as big-endian bytes.
    function _rpcChainId() private returns (uint256 id) {
        bytes memory answer = vm.rpc("eth_chainId", "[]");
        for (uint256 i; i < answer.length; ++i) {
            id = (id << 8) | uint8(answer[i]);
        }
    }

    /// @dev The address in `slot` of `account`'s storage.
    function _addressAt(address account, bytes32 slot) private view returns (address) {
        return address(uint160(uint256(vm.load(account, slot))));
    }
}
