// SPDX-License-Identifier: MIT
// Pinned to 0.8.23, the version the Delegation Framework v1.3.0 pins in CaveatEnforcer and Types.
pragma solidity 0.8.23;

import {CaveatEnforcer} from "@delegation-framework/enforcers/CaveatEnforcer.sol";
import {ModeCode} from "@delegation-framework/utils/Types.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {ExecutionLib} from "@erc7579/lib/ExecutionLib.sol";
import {ModeLib, CallType, ExecType, CALLTYPE_SINGLE, EXECTYPE_DEFAULT} from "@erc7579/lib/ModeLib.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {Ownable2StepUpgradeable} from "@openzeppelin/contracts-upgradeable/access/Ownable2StepUpgradeable.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";

import {IMultiVault} from "./interfaces/IMultiVault.sol";

/// @title QuestVoteEnforcer
/// @notice ERC-7710 caveat enforcer for Intuition.box Quest votes (`spec/plan/quest-delegation.md`,
///         spec ADRs 0005, 0033). Every Quest link carries it: the manager link (voting account to
///         the owner's delegation manager) and every delegation and relay. It lets a chain move TRUST
///         only on entries of one quest, in each link's domain, only to the owner's wallet, and
///         only as a deposit on the vault's default curve (spec ADRs 0128, 0129). The owner's
///         delegation manager redeeming the manager link alone casts an own vote: no window, no
///         cap, no use flag. Every other redemption is delegated, the wallet's own included (spec
///         ADR 0129): up to each link's cap, inside the quest's delegation window read from
///         admin-held schedule triples, once per delegation or relay and quest. It runs behind an
///         ERC-1967 proxy, the address every delegation names: only the Timelock upgrades it, after
///         its delay, and the pauser (the DAO's Safe) can stop every vote through it at once (spec
///         ADR 0110). Only the DelegationManager of its settings runs its hook (spec ADR 0122).
/// @dev Terms are signed; args are redeemer witnesses, each verified against live MultiVault state
///      before it is trusted (spec ADR 0008). The use flag is keyed by `msg.sender`, like the
///      framework's stateful enforcers, then by the link's delegation hash. Since spec ADR 0122
///      `msg.sender` is always the DelegationManager; the key stays, so `isUsed` and the storage keep
///      their shape and a version that accepts another manager needs no migration. The manager
///      link sets no flag; every chain runs the hook of the first link the owner's delegation
///      manager signed with that link's hash, so a delegate and its sub-delegates share that
///      link's use (ADR 0004; reasoning in SECURITY_REVIEW.md). UUPS: the
///      settings, the roles and every flag live in the proxy's ERC-7201 namespace
///      (`QuestVoteEnforcerStorage`, spec ADR 0114), set once by `initialize`; the implementation's
///      constructor disables initializers, so the implementation itself never holds state.
contract QuestVoteEnforcer is
    CaveatEnforcer,
    Initializable,
    UUPSUpgradeable,
    Ownable2StepUpgradeable,
    PausableUpgradeable
{
    using ModeLib for ModeCode;

    ////////////////////////////// Types //////////////////////////////

    /// @notice Signed caveat terms: `abi.encode(wallet, domainId, capPerQuest)` for a delegation or a
    ///         relay, `abi.encode(wallet, domainId, capPerQuest, manager)` for a manager link (spec ADR 0033),
    ///         `abi.encode(wallet, domainId, capPerQuest, manager, delegateLink)` for either with the
    ///         delegate's manager link checked (spec ADR 0039).
    /// @param wallet The owner's wallet: the only receiver allowed. A redeemer equal to it is delegated
    ///        like any other (spec ADR 0129).
    /// @param domainId The domain's term id: the DAO (depth 0) or the collection (depth 1), each
    ///        covering every quest of the collection, or one quest (depth 2, that quest only) (spec
    ///        ADRs 0004, 0031, 0112).
    /// @param capPerQuest The most TRUST, in wei, one delegated execution may deposit on a quest.
    /// @param manager The owner's delegation manager on a manager link (the voting account to
    ///        delegation manager link); zero on a delegation or a relay.
    /// @param delegateLink The hash of the delegate's manager link: once the DelegationManager reports
    ///        it disabled, this link stops; zero checks nothing.
    struct Terms {
        address wallet;
        bytes32 domainId;
        uint256 capPerQuest;
        address manager;
        bytes32 delegateLink;
    }

    /// @notice A redeemer's witness for one schedule triple `(quest, starts_on | ends_on, atom)`.
    /// @param timestamp The timestamp atom's data: a unix time as decimal text (spec ADR 0002).
    /// @param admin A listed admin holding shares on the schedule triple: the same admin for both
    ///        dates of a vote (spec ADR 0121).
    struct ScheduleWitness {
        bytes timestamp;
        address admin;
    }

    /// @notice Redeemer args, `abi.encode(Args)` (spec ADR 0008). Untrusted.
    /// @param questId The quest atom id.
    /// @param entryIds The entry atom behind each term id of the execution, in order.
    /// @param startsOn The `starts_on` witness; ignored on an own vote.
    /// @param endsOn The `ends_on` witness, naming the start's admin (spec ADR 0121); ignored on an
    ///        own vote.
    struct Args {
        bytes32 questId;
        bytes32[] entryIds;
        ScheduleWitness startsOn;
        ScheduleWitness endsOn;
    }

    /// @notice The settings `initialize` sets once, in the proxy's deployment (spec ADR 0110). Only an
    ///         upgrade through the Timelock can change them.
    /// @param multiVault The Intuition MultiVault every vote targets and every check reads.
    /// @param delegationManager The Delegation Framework's DelegationManager, the only caller of
    ///        `beforeHook` (spec ADR 0122): the canonical v1.3.0 one on 13579 and 1155.
    /// @param daoId The DAO level: the term id of the triple `(DAO, of, intuition.box)` (spec ADR 0112).
    /// @param collectionId The quests level: the collection atom every voted quest belongs to.
    /// @param bestOfId The `best of` predicate atom: `(entry, best of, quest)` is an entry of the quest.
    /// @param subdomainOfId The `is subdomain of` predicate atom: `(quest, is subdomain of,
    ///        collection)` makes a quest one of the quests (spec ADR 0134).
    /// @param startsOnId The `starts_on` predicate atom.
    /// @param endsOnId The `ends_on` predicate atom.
    /// @param delegateOpens Seconds after a quest's start before delegates may vote.
    /// @param delegateCloses Seconds before a quest's end after which delegates may not vote.
    struct Config {
        IMultiVault multiVault;
        IDelegationManager delegationManager;
        bytes32 daoId;
        bytes32 collectionId;
        bytes32 bestOfId;
        bytes32 subdomainOfId;
        bytes32 startsOnId;
        bytes32 endsOnId;
        uint64 delegateOpens;
        uint64 delegateCloses;
    }

    /// @notice Every piece of the enforcer's own state, in one ERC-7201 namespace of the proxy (spec
    ///         ADR 0114). Append-only: a later version adds members after the last one and never
    ///         moves, retypes or removes one, so the settings, the roles, the admins and the use
    ///         flags survive every upgrade. Slots from `STORAGE_LOCATION`: 0 `multiVault`, 1 `daoId`,
    ///         2 `collectionId`, 3 `bestOfId`, 4 `startsOnId`, 5 `endsOnId`, 6 `delegateOpens`
    ///         (bytes 0-7) and `delegateCloses` (bytes 8-15), 7 `timelock`, 8 `pauser`, 9 `admins`,
    ///         10 `used`, then the members appended since: 11 `delegationManager` (spec ADR 0122)
    ///         and 12 `subdomainOfId` (spec ADR 0134) (pinned by
    ///         `storage-layout/QuestVoteEnforcerStorage.json` and `test/QuestVoteEnforcer.layout.t.sol`,
    ///         spec ADR 0118).
    /// @custom:storage-location erc7201:intuition-box.storage.QuestVoteEnforcer
    struct QuestVoteEnforcerStorage {
        IMultiVault multiVault;
        bytes32 daoId;
        bytes32 collectionId;
        bytes32 bestOfId;
        bytes32 startsOnId;
        bytes32 endsOnId;
        uint64 delegateOpens;
        uint64 delegateCloses;
        address timelock;
        address pauser;
        mapping(address account => bool listed) admins;
        mapping(address delegationManager => mapping(bytes32 delegationHash => mapping(bytes32 questId => bool used)))
            used;
        IDelegationManager delegationManager;
        bytes32 subdomainOfId;
    }

    ////////////////////////////// Custom errors //////////////////////////////

    /// @notice An address that must be set is the zero address.
    error ZeroAddress();
    /// @notice The DelegationManager `initialize` was given holds no code (spec ADR 0122).
    error NoCodeAt(address account);
    /// @notice A term id `initialize` needs is zero.
    error ZeroTermId();
    /// @notice The DAO or the collection `initialize` was given is not a created term on the MultiVault.
    error TermNotCreated(bytes32 termId);
    /// @notice `initialize` got more initial admins than `MAX_INITIAL_ADMINS`.
    error TooManyAdmins(uint256 count, uint256 max);
    /// @notice `setAdmin` would not change the admin's listing.
    error AdminUnchanged(address admin, bool listed);
    /// @notice The owner role cannot be renounced (spec ADR 0005).
    error RenounceDisabled();
    /// @notice The execution is not a single call in default execution mode.
    error InvalidExecutionMode(ModeCode mode);
    /// @notice The terms are not `TERMS_LENGTH`, `MANAGER_TERMS_LENGTH` or `LINKED_TERMS_LENGTH` bytes.
    error InvalidTermsLength(uint256 length);
    /// @notice The execution does not target the MultiVault.
    error InvalidTarget(address target);
    /// @notice The execution is not deposit, depositBatch, redeem or redeemBatch.
    error InvalidMethod(bytes4 selector);
    /// @notice The execution credits another account than the owner's wallet.
    error InvalidReceiver(address receiver, address wallet);
    /// @notice The execution carries no term id or more than `MAX_TERMS_PER_CALL`.
    error TermCountOutOfRange(uint256 count);
    /// @notice The args name a different number of entries than the execution has term ids.
    error ArgsLengthMismatch(uint256 entries, uint256 termIds);
    /// @notice The term id is neither `(entry, best of, quest)` nor its counter-triple.
    error NotAQuestEntry(bytes32 termId, bytes32 entryId, bytes32 questId);
    /// @notice `(quest, is subdomain of, collection)` does not exist: the quest is not one of the
    ///         quests, as a proposal no admin has scheduled is not (spec ADRs 0008, 0134).
    error QuestNotInCollection(bytes32 questId);
    /// @notice The domain is neither the DAO (depth 0), the collection (depth 1) nor the quest voted
    ///         on (depth 2) (spec ADR 0112).
    error QuestNotInDomain(bytes32 questId, bytes32 domainId);
    /// @notice The execution calls `redeem` or `redeemBatch`: every vote only deposits, a delegate's,
    ///         the wallet's and an own vote alike (spec ADRs 0004, 0033, 0129).
    error DelegateCannotRedeem(address redeemer, address wallet);
    /// @notice A deposit names another curve than the vault's default, on every vote, an own vote
    ///         included (spec ADR 0128).
    error CurveNotDefault(uint256 curveId, uint256 defaultCurveId);
    /// @notice A deposit batch carries fewer curve ids than term ids, on every vote (spec ADR 0128).
    error CurveCountMismatch(uint256 curves, uint256 termIds);
    /// @notice A delegated execution sends more TRUST than the delegation's cap per quest.
    error CapExceeded(uint256 value, uint256 capPerQuest);
    /// @notice A timestamp atom's data is not 1 to `MAX_TIMESTAMP_DIGITS` decimal digits.
    error InvalidTimestamp(bytes data);
    /// @notice No atom holds the witnessed timestamp data.
    error ScheduleAtomMissing(bytes32 atomId);
    /// @notice `(quest, predicate, atom)` does not exist.
    error ScheduleTripleMissing(bytes32 questId, bytes32 predicateId, bytes32 atomId);
    /// @notice The vault does not report the schedule triple as a positive triple (SECURITY_REVIEW.md, vault facts).
    error ScheduleTripleNotPositive(bytes32 tripleId);
    /// @notice The witnessed schedule holder is not a listed admin.
    error NotAnAdmin(address account);
    /// @notice The listed admin holds no shares on the schedule triple, on the default curve.
    error ScheduleNotHeld(bytes32 tripleId, address admin);
    /// @notice The two schedule witnesses name two accounts: both dates of a delegated vote come
    ///         from one admin (spec ADR 0121).
    error ScheduleAdminsDiffer(address startsOnAdmin, address endsOnAdmin);
    /// @notice A delegated execution runs outside `[start + DELEGATE_OPENS, end - DELEGATE_CLOSES]`.
    error OutsideDelegationWindow(bytes32 questId, uint256 start, uint256 end, uint256 timestamp);
    /// @notice The delegation was already used on this quest (spec ADR 0004).
    error DelegationAlreadyUsed(bytes32 delegationHash, bytes32 questId);
    /// @notice A manager link's delegator is not the voting account of the wallet its terms name (spec ADR 0033).
    error ManagerLinkNotFromVotingAccount(address delegator, address votingAccount);
    /// @notice The delegate's manager link this link names was disabled (spec ADR 0039).
    error DelegateLinkDisabled(bytes32 delegateLink);
    /// @notice Only the Timelock upgrades the enforcer (spec ADR 0110).
    error NotTheTimelock(address account);
    /// @notice Only the pauser pauses and unpauses the enforcer (spec ADR 0110).
    error NotThePauser(address account);
    /// @notice Only the DelegationManager of the settings runs `beforeHook` (spec ADR 0122).
    error NotDelegationManager(address caller);

    ////////////////////////////// Events //////////////////////////////

    /// @notice A delegation was used on a quest by a delegated deposit: it cannot be used there again.
    /// @param delegationManager The DelegationManager that called the hook: `DELEGATION_MANAGER()`,
    ///        the only caller (spec ADR 0122).
    /// @param delegationHash The hash of the delegation link carrying this caveat.
    /// @param questId The quest atom id.
    /// @param wallet The owner's wallet, credited with the shares.
    /// @param redeemer The account that redeemed the chain: a delegate, or the owner's wallet (spec
    ///        ADR 0129).
    event DelegationUsed(
        address indexed delegationManager,
        bytes32 indexed delegationHash,
        bytes32 indexed questId,
        address wallet,
        address redeemer
    );

    /// @notice The owner listed or delisted a quest admin.
    /// @param admin The admin wallet.
    /// @param listed True when listed, false when removed.
    event AdminSet(address indexed admin, bool listed);

    /// @notice The proxy was initialized: its settings, its Timelock and its pauser, kept until an
    ///         upgrade changes them (spec ADR 0115).
    /// @param config The settings.
    /// @param timelock The only account that may upgrade.
    /// @param pauser The account that may pause and unpause.
    event SettingsInitialized(Config config, address indexed timelock, address indexed pauser);

    ////////////////////////////// State //////////////////////////////

    /// @notice Byte length of a delegation's or a relay's terms, `abi.encode(wallet, domainId, capPerQuest)`.
    uint256 public constant TERMS_LENGTH = 96;
    /// @notice Byte length of a manager link's terms, `abi.encode(wallet, domainId, capPerQuest, manager)`.
    uint256 public constant MANAGER_TERMS_LENGTH = 128;
    /// @notice Byte length of terms naming the delegate's manager link,
    ///         `abi.encode(wallet, domainId, capPerQuest, manager, delegateLink)` (spec ADR 0039).
    uint256 public constant LINKED_TERMS_LENGTH = 160;
    /// @notice The Delegation Framework v1.3.0 SimpleFactory that deploys voting accounts, at its
    ///         canonical CREATE2 address on 13579 and 1155.
    address public constant SIMPLE_FACTORY = 0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c;
    /// @notice The canonical v1.3.0 HybridDeleGator implementation behind every voting account.
    address public constant HYBRID_DELEGATOR_IMPL = 0x48dBe696A4D990079e039489bA2053B36E8FFEC4;
    /// @notice The CREATE2 salt of every voting account: one per wallet (spec ADR 0012).
    bytes32 public constant VOTING_ACCOUNT_SALT = bytes32(0);
    /// @dev The ERC1967Proxy creation code the Smart Accounts Kit deploys voting accounts with
    ///      (the delegation-abis package 0.11.0, its `ERC1967Proxy.bytecode`), so `votingAccountOf` derives
    ///      the same address as the app. Pinned against a deployed voting account on the fork.
    bytes private constant PROXY_CREATION_CODE =
        hex"60806040526040516103f03803806103f08339810160408190526100229161025e565b61002c8282610033565b5050610341565b61003c82610091565b6040516001600160a01b038316907fbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b905f90a280511561008557610080828261010c565b505050565b61008d61017f565b5050565b806001600160a01b03163b5f036100cb57604051634c9c8ce360e01b81526001600160a01b03821660048201526024015b60405180910390fd5b7f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc80546001600160a01b0319166001600160a01b0392909216919091179055565b60605f80846001600160a01b0316846040516101289190610326565b5f60405180830381855af49150503d805f8114610160576040519150601f19603f3d011682016040523d82523d5f602084013e610165565b606091505b5090925090506101768583836101a0565b95945050505050565b341561019e5760405163b398979f60e01b815260040160405180910390fd5b565b6060826101b5576101b0826101ff565b6101f8565b81511580156101cc57506001600160a01b0384163b155b156101f557604051639996b31560e01b81526001600160a01b03851660048201526024016100c2565b50805b9392505050565b80511561020f5780518082602001fd5b604051630a12f52160e11b815260040160405180910390fd5b634e487b7160e01b5f52604160045260245ffd5b5f5b8381101561025657818101518382015260200161023e565b50505f910152565b5f806040838503121561026f575f80fd5b82516001600160a01b0381168114610285575f80fd5b60208401519092506001600160401b03808211156102a1575f80fd5b818501915085601f8301126102b4575f80fd5b8151818111156102c6576102c6610228565b604051601f8201601f19908116603f011681019083821181831017156102ee576102ee610228565b81604052828152886020848701011115610306575f80fd5b61031783602083016020880161023c565b80955050505050509250929050565b5f825161033781846020870161023c565b9190910192915050565b60a38061034d5f395ff3fe6080604052600a600c565b005b60186014601a565b6050565b565b5f604b7f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc546001600160a01b031690565b905090565b365f80375f80365f845af43d5f803e8080156069573d5ff35b3d5ffdfea2646970667358221220fd2cc92935c943d341edacaf5318a0b9ab0185ce62ef72e95ab393ef358730c464736f6c63430008170033";
    /// @notice Most term ids one execution may carry; bounds the entry and curve loops.
    uint256 public constant MAX_TERMS_PER_CALL = 32;
    /// @notice Most digits a timestamp atom may hold; bounds the parse loop and rules out overflow.
    uint256 public constant MAX_TIMESTAMP_DIGITS = 12;
    /// @notice Most admins `initialize` lists; bounds its loop.
    uint256 public constant MAX_INITIAL_ADMINS = 16;
    /// @notice The vault type of a positive triple in `getVaultType` (0 atom, 1 triple, 2 counter-triple).
    uint8 public constant VAULT_TYPE_TRIPLE = 1;

    /// @dev The ERC-7201 slot of `QuestVoteEnforcerStorage`:
    ///      `keccak256(abi.encode(uint256(keccak256("intuition-box.storage.QuestVoteEnforcer")) - 1)) & ~bytes32(uint256(0xff))`
    ///      (`cast index-erc7201 intuition-box.storage.QuestVoteEnforcer`; spec ADR 0114).
    bytes32 private constant STORAGE_LOCATION = 0x50f8e1063597247dabef0b58ece0d81fcb066aeac7bef7646176dc0d59b2ba00;

    ////////////////////////////// Modifiers //////////////////////////////

    /// @dev The pauser only (spec ADR 0110).
    modifier onlyPauser() {
        if (msg.sender != _getStorage().pauser) revert NotThePauser(msg.sender);
        _;
    }

    /// @dev The DelegationManager of the settings only (spec ADR 0122). On the implementation, whose
    ///      setting is zero, no caller passes.
    modifier onlyDelegationManager() {
        if (msg.sender != address(_getStorage().delegationManager)) revert NotDelegationManager(msg.sender);
        _;
    }

    ////////////////////////////// Constructor and initializer //////////////////////////////

    /// @notice Deploys an implementation that can never be initialized: only a proxy holds state.
    constructor() {
        _disableInitializers();
    }

    /// @notice Sets the settings, the owner, the initial admins, the Timelock and the pauser, once,
    ///         inside the proxy's deployment so nobody can initialize it first (spec ADRs 0110, 0115).
    /// @param _config The settings; the DAO and the collection must be created terms on the vault,
    ///        and the DelegationManager must hold code.
    /// @param _owner The account that keeps the admin list: the DAO's Safe (spec ADRs 0005, 0133).
    /// @param _timelock The only account that may upgrade: the `TimelockController` the DAO's Safe
    ///        proposes and executes through, whose delay starts at 0 until the Safe raises it to 7
    ///        days (spec ADR 0132).
    /// @param _pauser The account that may pause and unpause: the DAO's Safe.
    /// @param _initialAdmins The quest admin wallets listed from the start, at most `MAX_INITIAL_ADMINS`.
    function initialize(
        Config calldata _config,
        address _owner,
        address _timelock,
        address _pauser,
        address[] calldata _initialAdmins
    ) external initializer {
        if (
            address(_config.multiVault) == address(0) || address(_config.delegationManager) == address(0)
                || _timelock == address(0) || _pauser == address(0)
        ) revert ZeroAddress();
        // A wallet or a typo could never run the hook, so no vote could pass (spec ADR 0122).
        if (address(_config.delegationManager).code.length == 0) revert NoCodeAt(address(_config.delegationManager));
        if (
            _config.daoId == bytes32(0) || _config.collectionId == bytes32(0) || _config.bestOfId == bytes32(0)
                || _config.subdomainOfId == bytes32(0) || _config.startsOnId == bytes32(0)
                || _config.endsOnId == bytes32(0)
        ) revert ZeroTermId();
        uint256 count_ = _initialAdmins.length;
        if (count_ > MAX_INITIAL_ADMINS) revert TooManyAdmins(count_, MAX_INITIAL_ADMINS);
        // The DAO is a triple, the collection an atom: both must exist (spec ADR 0112).
        if (!_config.multiVault.isTermCreated(_config.daoId)) revert TermNotCreated(_config.daoId);
        if (!_config.multiVault.isTermCreated(_config.collectionId)) revert TermNotCreated(_config.collectionId);

        __Ownable_init(_owner);
        __Ownable2Step_init();
        __Pausable_init();
        __UUPSUpgradeable_init();

        QuestVoteEnforcerStorage storage $ = _getStorage();
        $.multiVault = _config.multiVault;
        $.delegationManager = _config.delegationManager;
        $.daoId = _config.daoId;
        $.collectionId = _config.collectionId;
        $.bestOfId = _config.bestOfId;
        $.subdomainOfId = _config.subdomainOfId;
        $.startsOnId = _config.startsOnId;
        $.endsOnId = _config.endsOnId;
        $.delegateOpens = _config.delegateOpens;
        $.delegateCloses = _config.delegateCloses;
        $.timelock = _timelock;
        $.pauser = _pauser;
        emit SettingsInitialized(_config, _timelock, _pauser);
        for (uint256 i_; i_ < count_; ++i_) {
            _setAdmin(_initialAdmins[i_], true);
        }
    }

    ////////////////////////////// External functions //////////////////////////////

    /// @notice Lists or delists a quest admin. A schedule triple counts only while an admin holding
    ///         it is listed: delisting withdraws that authority from the next vote on.
    /// @param _admin The admin wallet.
    /// @param _listed True to list, false to remove.
    function setAdmin(address _admin, bool _listed) external onlyOwner {
        _setAdmin(_admin, _listed);
    }

    /// @notice Whether an account is a listed quest admin.
    /// @param _account The account.
    /// @return listed_ True when listed.
    function isAdmin(address _account) external view returns (bool listed_) {
        listed_ = _getStorage().admins[_account];
    }

    /// @notice Whether a delegation was used on a quest by a delegated deposit. Never cleared.
    /// @param _delegationManager The DelegationManager the redemption went through: only
    ///        `DELEGATION_MANAGER()` runs the hook (spec ADR 0122), so any other reads false.
    /// @param _delegationHash The delegation's hash.
    /// @param _questId The quest atom id.
    /// @return used_ True once used.
    function isUsed(address _delegationManager, bytes32 _delegationHash, bytes32 _questId)
        external
        view
        returns (bool used_)
    {
        used_ = _getStorage().used[_delegationManager][_delegationHash][_questId];
    }

    /// @notice Stops every vote through the enforcer at once: `beforeHook` reverts `EnforcedPause`
    ///         until `unpause` (spec ADRs 0110, 0117). Votes sent from a wallet directly never touch
    ///         the enforcer and go on.
    function pause() external onlyPauser {
        _pause();
    }

    /// @notice Lets votes through the enforcer again.
    function unpause() external onlyPauser {
        _unpause();
    }

    /// @notice The MultiVault every vote must target and every check reads.
    /// @dev Named like the immutable it replaces, for the callers' ABI (spec ADR 0113).
    /// @return multiVault_ The MultiVault.
    function MULTI_VAULT() external view returns (IMultiVault multiVault_) {
        multiVault_ = _getStorage().multiVault;
    }

    /// @notice The DelegationManager, the only caller of `beforeHook` (spec ADR 0122).
    /// @dev Named like the other settings (spec ADR 0113).
    /// @return delegationManager_ The DelegationManager.
    function DELEGATION_MANAGER() external view returns (IDelegationManager delegationManager_) {
        delegationManager_ = _getStorage().delegationManager;
    }

    /// @notice The DAO level: the term id of the triple `(DAO, of, intuition.box)` (spec ADR 0112).
    /// @return daoId_ The DAO's term id.
    function DAO_ID() external view returns (bytes32 daoId_) {
        daoId_ = _getStorage().daoId;
    }

    /// @notice The quests level: the collection atom every voted quest belongs to.
    /// @return collectionId_ The collection's atom id.
    function COLLECTION_ID() external view returns (bytes32 collectionId_) {
        collectionId_ = _getStorage().collectionId;
    }

    /// @notice The `best of` predicate atom: `(entry, best of, quest)` is an entry of the quest.
    /// @return bestOfId_ Its atom id.
    function BEST_OF_ID() external view returns (bytes32 bestOfId_) {
        bestOfId_ = _getStorage().bestOfId;
    }

    /// @notice The `is subdomain of` predicate atom: a quest is one of the quests when `(quest, is
    ///         subdomain of, collection)` exists (spec ADR 0134).
    /// @return subdomainOfId_ Its atom id.
    function SUBDOMAIN_OF_ID() external view returns (bytes32 subdomainOfId_) {
        subdomainOfId_ = _getStorage().subdomainOfId;
    }

    /// @notice The `starts_on` predicate atom.
    /// @return startsOnId_ Its atom id.
    function STARTS_ON_ID() external view returns (bytes32 startsOnId_) {
        startsOnId_ = _getStorage().startsOnId;
    }

    /// @notice The `ends_on` predicate atom.
    /// @return endsOnId_ Its atom id.
    function ENDS_ON_ID() external view returns (bytes32 endsOnId_) {
        endsOnId_ = _getStorage().endsOnId;
    }

    /// @notice Seconds after a quest's start before delegates may vote.
    /// @return delegateOpens_ The offset in seconds.
    function DELEGATE_OPENS() external view returns (uint64 delegateOpens_) {
        delegateOpens_ = _getStorage().delegateOpens;
    }

    /// @notice Seconds before a quest's end after which delegates may not vote.
    /// @return delegateCloses_ The offset in seconds.
    function DELEGATE_CLOSES() external view returns (uint64 delegateCloses_) {
        delegateCloses_ = _getStorage().delegateCloses;
    }

    /// @notice The only account that may upgrade the enforcer: the Timelock (spec ADR 0110).
    /// @return timelock_ The Timelock's address.
    function timelock() external view returns (address timelock_) {
        timelock_ = _getStorage().timelock;
    }

    /// @notice The account that may pause and unpause the enforcer: the DAO's Safe (spec ADR 0110).
    /// @return pauser_ The pauser's address.
    function pauser() external view returns (address pauser_) {
        pauser_ = _getStorage().pauser;
    }

    ////////////////////////////// Public functions //////////////////////////////

    /// @notice Always reverts: ownership can be transferred (two steps), never renounced, so the
    ///         admin list can always be kept (spec ADR 0005).
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    /// @notice The voting account of `_wallet`: the HybridDeleGator the SimpleFactory deploys for it
    ///         with `VOTING_ACCOUNT_SALT`, `_wallet` as owner and no passkey (spec ADRs 0012, 0033).
    /// @param _wallet The owner's wallet.
    /// @return votingAccount_ Its CREATE2 address, deployed or not.
    function votingAccountOf(address _wallet) public pure returns (address votingAccount_) {
        bytes32 initCodeHash_ = keccak256(votingAccountInitCode(_wallet));
        votingAccount_ = address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), SIMPLE_FACTORY, VOTING_ACCOUNT_SALT, initCodeHash_))))
        );
    }

    /// @notice The creation code the SimpleFactory deploys `_wallet`'s voting account with: the
    ///         ERC1967Proxy to `HYBRID_DELEGATOR_IMPL`, initialized with `_wallet` as owner.
    /// @param _wallet The owner's wallet.
    /// @return initCode_ The bytes `SimpleFactory.deploy` takes with `VOTING_ACCOUNT_SALT`.
    function votingAccountInitCode(address _wallet) public pure returns (bytes memory initCode_) {
        bytes memory initData_ = abi.encodeWithSignature(
            "initialize(address,string[],uint256[],uint256[])",
            _wallet,
            new string[](0),
            new uint256[](0),
            new uint256[](0)
        );
        initCode_ = abi.encodePacked(PROXY_CREATION_CODE, abi.encode(HYBRID_DELEGATOR_IMPL, initData_));
    }

    /// @notice Checks one execution against the delegation's terms; records a delegated use. Reverts
    ///         `EnforcedPause` while the enforcer is paused (spec ADR 0110), and
    ///         `NotDelegationManager` for any caller but `DELEGATION_MANAGER()` (spec ADR 0122).
    /// @dev First the pause, then the caller, before anything the hook carries is read. Then the
    ///      mode and the terms: a non-zero `delegateLink` must not be disabled on the
    ///      DelegationManager (spec ADR 0039, a view call on it). Then the checks in spec ADR 0005
    ///      order: 1. single default mode, MultiVault target, vote selector, receiver == wallet,
    ///      1..32 terms; a manager link comes from the wallet's voting account (spec ADR 0033);
    ///      every vote deposits only (spec ADR 0129); 5a. the cap (delegated), then the default
    ///      curve, read live, for every vote (spec ADR 0128); 2. each term id is
    ///      `(entry, best of, quest)` or its counter-triple; 3. the quest is one of the quests
    ///      (`is subdomain of`, spec ADR 0134) and in the domain; an own vote stops here; 5b. one
    ///      admin's schedule (both witnesses name the same admin, spec ADR 0121) and the window;
    ///      5c. the delegation is unused on the quest, then marked used. Check 4, the owner's
    ///      path, is gone (spec ADR 0129): a redeemer equal to the wallet is delegated. External
    ///      calls are view calls to the MultiVault and to the DelegationManager of the settings;
    ///      the one write follows them. A manager link redeemed by the delegation manager it names
    ///      is the owner's own vote: no window, cap or flag. Redeemed by anyone else, the wallet
    ///      included, it checks as a delegated link but sets no flag: the delegations the manager
    ///      signs carry the once-per-quest rule.
    /// @param _terms abi-encoded `Terms`, signed by the delegator.
    /// @param _args abi-encoded `Args` from the redeemer; untrusted.
    /// @param _mode The execution mode; only single call type, default exec type.
    /// @param _executionCalldata The packed single execution (target, value, callData).
    /// @param _delegationHash The hash of the delegation link carrying this caveat.
    /// @param _delegator The delegator of the link carrying this caveat.
    /// @param _redeemer The account that called `redeemDelegations`.
    function beforeHook(
        bytes calldata _terms,
        bytes calldata _args,
        ModeCode _mode,
        bytes calldata _executionCalldata,
        bytes32 _delegationHash,
        address _delegator,
        address _redeemer
    ) public override whenNotPaused onlyDelegationManager {
        _validateMode(_mode);
        Terms memory terms_ = getTermsInfo(_terms);
        // Read on the DelegationManager, the only caller, whose `disabledDelegations` gates every
        // chain it redeems.
        if (terms_.delegateLink != bytes32(0) && IDelegationManager(msg.sender).disabledDelegations(terms_.delegateLink)) {
            revert DelegateLinkDisabled(terms_.delegateLink);
        }
        (bool isDeposit_, uint256 value_, bytes32[] memory termIds_, uint256[] memory curveIds_) =
            _decodeVote(_executionCalldata, terms_.wallet);
        Args memory args_ = getArgsInfo(_args);
        if (args_.entryIds.length != termIds_.length) revert ArgsLengthMismatch(args_.entryIds.length, termIds_.length);

        bool managerLink_ = terms_.manager != address(0);
        if (managerLink_) {
            address votingAccount_ = votingAccountOf(terms_.wallet);
            if (_delegator != votingAccount_) revert ManagerLinkNotFromVotingAccount(_delegator, votingAccount_);
        }
        if (!isDeposit_) revert DelegateCannotRedeem(_redeemer, terms_.wallet);

        bool ownVote_ = managerLink_ && _redeemer == terms_.manager;
        if (!ownVote_ && value_ > terms_.capPerQuest) revert CapExceeded(value_, terms_.capPerQuest);
        (, uint256 defaultCurveId_) = _getStorage().multiVault.getBondingCurveConfig();
        _validateCurves(curveIds_, termIds_.length, defaultCurveId_);

        _validateEntries(termIds_, args_.entryIds, args_.questId);
        _validateDomain(args_.questId, terms_.domainId);
        if (ownVote_) return;

        _validateWindow(args_, defaultCurveId_);
        if (managerLink_) return;
        _useDelegation(_delegationHash, args_.questId);
        emit DelegationUsed(msg.sender, _delegationHash, args_.questId, terms_.wallet, _redeemer);
    }

    /// @notice Decodes and length-checks caveat terms.
    /// @param _terms abi-encoded `Terms`.
    /// @return terms_ The decoded terms.
    function getTermsInfo(bytes calldata _terms) public pure returns (Terms memory terms_) {
        if (_terms.length == TERMS_LENGTH) {
            (terms_.wallet, terms_.domainId, terms_.capPerQuest) = abi.decode(_terms, (address, bytes32, uint256));
        } else if (_terms.length == MANAGER_TERMS_LENGTH) {
            (terms_.wallet, terms_.domainId, terms_.capPerQuest, terms_.manager) =
                abi.decode(_terms, (address, bytes32, uint256, address));
            if (terms_.manager == address(0)) revert ZeroAddress();
        } else if (_terms.length == LINKED_TERMS_LENGTH) {
            terms_ = abi.decode(_terms, (Terms));
        } else {
            revert InvalidTermsLength(_terms.length);
        }
    }

    /// @notice Decodes redeemer args.
    /// @param _args abi-encoded `Args`.
    /// @return args_ The decoded args.
    function getArgsInfo(bytes calldata _args) public pure returns (Args memory args_) {
        args_ = abi.decode(_args, (Args));
    }

    /// @notice Reads a timestamp atom's data as a unix time (spec ADRs 0002, 0008).
    /// @dev 1 to `MAX_TIMESTAMP_DIGITS` bytes, each '0'-'9'; twelve digits cannot overflow.
    /// @param _data The atom data, decimal text such as "1765152000".
    /// @return timestamp_ The unix time in seconds.
    function parseTimestamp(bytes memory _data) public pure returns (uint256 timestamp_) {
        uint256 length_ = _data.length;
        if (length_ == 0 || length_ > MAX_TIMESTAMP_DIGITS) revert InvalidTimestamp(_data);
        for (uint256 i_; i_ < length_; ++i_) {
            uint8 char_ = uint8(_data[i_]);
            if (char_ < 0x30 || char_ > 0x39) revert InvalidTimestamp(_data);
            timestamp_ = timestamp_ * 10 + (char_ - 0x30);
        }
    }

    ////////////////////////////// Internal functions //////////////////////////////

    /// @dev The Timelock only (spec ADR 0110), so every upgrade waits the Timelock's delay.
    ///      `upgradeToAndCall` reaches this through the proxy only (`onlyProxy`).
    function _authorizeUpgrade(address) internal view override {
        if (msg.sender != _getStorage().timelock) revert NotTheTimelock(msg.sender);
    }

    ////////////////////////////// Private functions //////////////////////////////

    /// @dev The enforcer's namespace (ERC-7201, spec ADR 0114).
    function _getStorage() private pure returns (QuestVoteEnforcerStorage storage $) {
        assembly ("memory-safe") {
            $.slot := STORAGE_LOCATION
        }
    }

    /// @dev Check 5c: the delegation is unused on the quest under the DelegationManager, then marked
    ///      used. A helper so `beforeHook` keeps its stack within reach of `via_ir = false`.
    function _useDelegation(bytes32 _delegationHash, bytes32 _questId) private {
        mapping(bytes32 questId => bool used) storage used_ = _getStorage().used[msg.sender][_delegationHash];
        if (used_[_questId]) revert DelegationAlreadyUsed(_delegationHash, _questId);
        used_[_questId] = true;
    }

    /// @dev Lists or delists one admin; refuses the zero address and no-op changes.
    function _setAdmin(address _admin, bool _listed) private {
        if (_admin == address(0)) revert ZeroAddress();
        mapping(address account => bool listed) storage admins_ = _getStorage().admins;
        if (admins_[_admin] == _listed) revert AdminUnchanged(_admin, _listed);
        admins_[_admin] = _listed;
        emit AdminSet(_admin, _listed);
    }

    /// @dev Single call type and default exec type only, as the calldata decoding assumes and as
    ///      the framework's `AllowedMethodsEnforcer` and `ValueLteEnforcer` require.
    function _validateMode(ModeCode _mode) private pure {
        (CallType callType_, ExecType execType_,,) = _mode.decode();
        if (!(callType_ == CALLTYPE_SINGLE) || !(execType_ == EXECTYPE_DEFAULT)) revert InvalidExecutionMode(_mode);
    }

    /// @dev Check 1: target, selector, receiver and term count. `deposit` is
    ///      `(receiver, termId, curveId, minShares)`, `redeem` `(receiver, termId, curveId, shares,
    ///      minAssets)`, the batch methods `(receiver, termIds, curveIds, amounts, bounds)`: the
    ///      first three words are read, the rest is the vault's to check. Whatever arrays the vault
    ///      iterates, every term id it can touch is in `termIds_`, which checks 2 and 3 cover.
    ///      `value_` is the TRUST the execution sends, the whole of what the voting account spends.
    function _decodeVote(bytes calldata _executionCalldata, address _wallet)
        private
        view
        returns (bool isDeposit_, uint256 value_, bytes32[] memory termIds_, uint256[] memory curveIds_)
    {
        address target_;
        bytes calldata callData_;
        (target_, value_, callData_) = ExecutionLib.decodeSingle(_executionCalldata);
        if (target_ != address(_getStorage().multiVault)) revert InvalidTarget(target_);

        // forge-lint: disable-next-line(unsafe-typecast) - selector extraction truncates by design
        bytes4 selector_ = bytes4(callData_);
        address receiver_;
        if (selector_ == IMultiVault.deposit.selector || selector_ == IMultiVault.redeem.selector) {
            isDeposit_ = selector_ == IMultiVault.deposit.selector;
            termIds_ = new bytes32[](1);
            curveIds_ = new uint256[](1);
            (receiver_, termIds_[0], curveIds_[0]) = abi.decode(callData_[4:], (address, bytes32, uint256));
        } else if (selector_ == IMultiVault.depositBatch.selector || selector_ == IMultiVault.redeemBatch.selector) {
            isDeposit_ = selector_ == IMultiVault.depositBatch.selector;
            (receiver_, termIds_, curveIds_) = abi.decode(callData_[4:], (address, bytes32[], uint256[]));
        } else {
            revert InvalidMethod(selector_);
        }

        if (receiver_ != _wallet) revert InvalidReceiver(receiver_, _wallet);
        if (termIds_.length == 0 || termIds_.length > MAX_TERMS_PER_CALL) revert TermCountOutOfRange(termIds_.length);
    }

    /// @dev Check 5a: the curve id paired with each term id of a deposit, an own vote's included
    ///      (spec ADR 0128), is the vault's default, read live (governance-configurable). The loop
    ///      runs over the term count, at most `MAX_TERMS_PER_CALL`; a curve array shorter than the
    ///      term ids is refused, and extra curve ids pair with no term (the vault refuses both).
    function _validateCurves(uint256[] memory _curveIds, uint256 _termCount, uint256 _defaultCurveId) private pure {
        if (_curveIds.length < _termCount) revert CurveCountMismatch(_curveIds.length, _termCount);
        for (uint256 i_; i_ < _termCount; ++i_) {
            if (_curveIds[i_] != _defaultCurveId) revert CurveNotDefault(_curveIds[i_], _defaultCurveId);
        }
    }

    /// @dev Check 2, per term id. Bounded by `MAX_TERMS_PER_CALL` in `_decodeVote`.
    function _validateEntries(bytes32[] memory _termIds, bytes32[] memory _entryIds, bytes32 _questId) private view {
        QuestVoteEnforcerStorage storage $ = _getStorage();
        IMultiVault vault_ = $.multiVault;
        bytes32 bestOfId_ = $.bestOfId;
        uint256 length_ = _termIds.length;
        for (uint256 i_; i_ < length_; ++i_) {
            bytes32 entryTriple_ = vault_.calculateTripleId(_entryIds[i_], bestOfId_, _questId);
            if (_termIds[i_] != entryTriple_ && _termIds[i_] != vault_.getCounterIdFromTripleId(entryTriple_)) {
                revert NotAQuestEntry(_termIds[i_], _entryIds[i_], _questId);
            }
        }
    }

    /// @dev Check 3: `(quest, is subdomain of, collection)` exists (spec ADRs 0008, 0134), so the
    ///      quest is one of the quests, which a proposal, `(quest, best of, collection)` alone, is
    ///      not. Then the domain is the quest (depth 2), the collection (depth 1) or the DAO (depth
    ///      0) (spec ADR 0112). No other domain passes, even when a triple links it to the quest,
    ///      the collection or the DAO: anyone can create such a triple, so it would let a narrow
    ///      delegation vote on any quest (spec ADR 0031). The link between the collection and the
    ///      DAO is not read: the three ids are the settings'. Deeper domains wait for an attested
    ///      path.
    function _validateDomain(bytes32 _questId, bytes32 _domainId) private view {
        QuestVoteEnforcerStorage storage $ = _getStorage();
        IMultiVault vault_ = $.multiVault;
        bytes32 collectionId_ = $.collectionId;
        if (!vault_.isTermCreated(vault_.calculateTripleId(_questId, $.subdomainOfId, collectionId_))) {
            revert QuestNotInCollection(_questId);
        }
        if (_domainId != _questId && _domainId != collectionId_ && _domainId != $.daoId) {
            revert QuestNotInDomain(_questId, _domainId);
        }
    }

    /// @dev Check 5b, in this order: both witnesses name one admin (spec ADR 0121), compared before
    ///      anything is read, so a window is always one admin's start and that admin's end; then
    ///      the start's schedule triple counts, then the end's (`_scheduleDate`); then
    ///      `start + DELEGATE_OPENS <= now <= end - DELEGATE_CLOSES`, written without subtraction so
    ///      an early end cannot underflow. `block.timestamp`, never `block.number` (spec ADR 0002).
    function _validateWindow(Args memory _args, uint256 _defaultCurveId) private view {
        if (_args.startsOn.admin != _args.endsOn.admin) {
            revert ScheduleAdminsDiffer(_args.startsOn.admin, _args.endsOn.admin);
        }
        QuestVoteEnforcerStorage storage $ = _getStorage();
        uint256 start_ = _scheduleDate(_args.questId, $.startsOnId, _args.startsOn, _defaultCurveId);
        uint256 end_ = _scheduleDate(_args.questId, $.endsOnId, _args.endsOn, _defaultCurveId);
        // forge-lint: disable-next-line(block-timestamp) - day-scale windows; seconds of drift do not matter
        if (block.timestamp < start_ + $.delegateOpens || block.timestamp + $.delegateCloses > end_) {
            revert OutsideDelegationWindow(_args.questId, start_, end_, block.timestamp);
        }
    }

    /// @dev One schedule triple (spec ADR 0002; vault facts in SECURITY_REVIEW.md): the text parses; its atom exists;
    ///      `(quest, predicate, atom)`, recomputed here, exists and is a positive triple; the
    ///      witnessed holder is listed and holds shares on it on the default curve.
    function _scheduleDate(bytes32 _questId, bytes32 _predicateId, ScheduleWitness memory _witness, uint256 _curveId)
        private
        view
        returns (uint256 timestamp_)
    {
        QuestVoteEnforcerStorage storage $ = _getStorage();
        IMultiVault vault_ = $.multiVault;
        timestamp_ = parseTimestamp(_witness.timestamp);
        bytes32 atomId_ = vault_.calculateAtomId(_witness.timestamp);
        if (!vault_.isTermCreated(atomId_)) revert ScheduleAtomMissing(atomId_);
        bytes32 tripleId_ = vault_.calculateTripleId(_questId, _predicateId, atomId_);
        if (!vault_.isTermCreated(tripleId_)) revert ScheduleTripleMissing(_questId, _predicateId, atomId_);
        if (vault_.getVaultType(tripleId_) != VAULT_TYPE_TRIPLE) revert ScheduleTripleNotPositive(tripleId_);
        if (!$.admins[_witness.admin]) revert NotAnAdmin(_witness.admin);
        if (vault_.getShares(_witness.admin, tripleId_, _curveId) == 0) {
            revert ScheduleNotHeld(tripleId_, _witness.admin);
        }
    }
}
