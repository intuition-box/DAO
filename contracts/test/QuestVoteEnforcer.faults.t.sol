// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {ModeLib} from "@erc7579/lib/ModeLib.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";

import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {DelegationManagerMock} from "./mocks/DelegationManagerMock.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";
import {QuestVoteEnforcerV3Mock} from "./mocks/QuestVoteEnforcerV3Mock.sol";
import {EnforcerProxy} from "./utils/EnforcerProxy.sol";

// Admin 0 holds a week on every quest, admin 1 a later week and a half on quest 0 only.
uint256 constant START = 1_765_152_000;
uint256 constant END = START + 7 days;
uint256 constant LATER_START = START + 10 days;
uint256 constant LATER_END = START + 20 days;
// The enforcer's delegation window offsets, and every delegation's cap.
uint64 constant OPENS = 3 days;
uint64 constant CLOSES = 1 days;
uint256 constant CAP = 1 ether;
// The enforcer's ERC-7201 namespace, its first two mappings, its last plain member,
// `isDomainOfId`, and the mapping after it, `checkedLink` (spec ADRs 0114, 0134, 0150, 0167).
bytes32 constant NAMESPACE = 0x50f8e1063597247dabef0b58ece0d81fcb066aeac7bef7646176dc0d59b2ba00;
uint256 constant ADMINS_SLOT = 9;
uint256 constant USED_SLOT = 10;
uint256 constant LAST_SLOT = 13;
uint256 constant CHECKED_SLOT = 14;
// The third quest the handler knows: a proposal, best of the quests but never filed as one of
// them (spec ADR 0134).
uint256 constant PROPOSAL = 2;

/// The three terms a hook reads: a delegation or relay (96 bytes), a delegation naming its
/// delegate's link (160 bytes, spec ADR 0039) and the manager link (128 bytes, spec ADR 0033),
/// each also drawn in its full 224-byte form, with a depth and no snapshot root (spec ADR 0153).
enum Kind {
    Delegation,
    LinkedDelegation,
    ManagerLink
}

/// What the terms cover: the DAO, the quests or the quest voted on (spec ADRs 0031, 0134).
enum Domain {
    Dao,
    Quests,
    Quest
}

/// Who redeems: the wallet, its delegation manager, a delegate or a sub-delegate.
enum Redeemer {
    Wallet,
    Manager,
    Delegate,
    SubDelegate
}

/// At most one fault per vote, each named after the check that refuses it.
enum Fault {
    None,
    // DomainNotOnPath
    OtherQuestDomain,
    UnknownDomain,
    // LinkMissing: no admin's link hangs the proposal from the quests
    Proposal,
    // InvalidReceiver
    OtherReceiver,
    // NotAnEntry
    NotAnEntry,
    // CurveNotDefault
    OtherCurve,
    // CapExceeded, except on an own vote
    AboveTheCap,
    // DelegateCannotRedeem
    Redemption,
    // ScheduleAdminsDiffer, except on an own vote
    TwoAdmins,
    // ManagerLinkNotFromVotingAccount, on a manager link
    AnotherVotingAccount,
    // The other admin's window decides, except on an own vote
    AnotherAdminsSchedule,
    // NotAnEntry: the term of one quest, the args of the other
    TermOfAnotherQuest,
    // ScheduleNotHeld: the witnesses name the other admin, who holds none of their dates, except
    // on an own vote
    UnheldSchedule,
    // PathEndMismatch: the path stops at the quests, below the DAO
    PathBelowTheDao,
    // NotAnAdmin: a stranger named for the first hop
    UnlistedHopAdmin,
    // SessionTooDeep: full terms of depth 0 on a domain above the quest
    BeyondItsDepth,
    // DelegationWithoutEnforcer: the link below a manager link carries no enforcer, except on an
    // own vote
    Unenforced
}

/// One vote's choices, drawn from the fuzzer's seeds or written by a test.
struct Draw {
    Kind kind;
    // One of the four delegation hashes.
    uint8 delegation;
    // Quest 0 or 1; the proposal comes only with its fault.
    uint8 quest;
    Domain domain;
    // On the entry's counter triple.
    bool against;
    // Admin 1 holds dates on quest 0 only.
    uint8 scheduleAdmin;
    Redeemer redeemer;
    Fault fault;
    uint256 value;
    // Which delegate link a linked delegation names.
    uint8 link;
    // The full 224-byte terms, with `depth`: 2 to 8 when drawn, so the DAO is within reach.
    bool tree;
    uint8 depth;
    // The admin the path names at each hop; both hold every link of the tree.
    uint8 hopAdmin;
}

/// @notice Drives mostly valid votes, each with at most one fault, so every run reaches accepted
///         votes on every path while each rule is attacked, with admin delistings, disabled
///         delegate links, curve changes, pauses and upgrades, one of which extends the layout.
///         Each hook runs as the DelegationManager runs it, and ghosts record the properties of
///         spec ADRs 0004, 0005, 0033, 0039, 0110, 0114, 0121, 0128, 0129, 0134, 0150, 0153, 0154
///         and 0167.
contract QuestVoteEnforcerFaultHandler is Test {
    /// One vote as the hook reads it, once its fault is in.
    struct Vote {
        Kind kind;
        bytes32 hash;
        uint256 quest;
        bytes32 domain;
        address receiver;
        bytes32 termId;
        uint256 curve;
        uint256 value;
        bool redeem;
        uint256 startsAdmin;
        uint256 endsAdmin;
        // The witnesses carry the dates of `startsAdmin` and `endsAdmin` but name the other admin.
        bool unheld;
        // Drawn with no fault: only the state can refuse it.
        bool clean;
        address delegator;
        address redeemer;
        bytes32 link;
        // The full terms and their depth.
        bool tree;
        uint256 maxDepth;
        // The admin the path names at each hop, a stranger at the first one, the path stopping at
        // the quests.
        uint256 hopAdmin;
        bool strangerHop;
        bool shortPath;
        // The link below a delegated manager link carries no enforcer (spec ADR 0167).
        bool unenforced;
    }

    /// What the checks compare an accepted vote with, read before its hook.
    struct Before {
        bool paused;
        bool linkDisabled;
        bool flag;
        bool adminListed;
        uint256 defaultCurve;
        // The hop admin is listed and holds both links of the quest's path on the default curve.
        bool hopAdminListed;
        bool linksHeld;
    }

    MockMultiVault internal vault;
    QuestVoteEnforcer internal enforcer;
    DelegationManagerMock internal delegationManager;
    address internal owner;
    address internal timelock;
    address internal pauser;
    address[2] internal admins;
    bytes32[3] internal quests;
    bytes32 internal entry;
    bytes32 internal bestOf;
    bytes32 internal subdomainOf;
    bytes32 internal isDomainOf;
    bytes32 internal dao;
    bytes32 internal collection;
    address internal wallet;
    address internal votingAccount;
    address internal walletManager;
    address internal delegate;
    address internal subDelegate;
    address internal thief;
    address internal strangerVotingAccount;
    bytes32[4] internal hashes;
    bytes32 internal appendedSlot;

    /// @notice The two delegate links a linked delegation may name (spec ADR 0039).
    bytes32[2] public links;
    /// @notice The (delegation, quest) pairs a delegated vote used: the flags' ghost (ADR 0004).
    mapping(bytes32 delegationHash => mapping(bytes32 questId => bool used)) public ghostUsed;
    /// @notice Accepted votes that broke a rule every vote keeps (ghosts; the ADRs say none).
    uint256 public acceptedWhilePaused;
    uint256 public outsideTheDomain;
    uint256 public onAProposal;
    uint256 public offTheTree;
    uint256 public beyondTheDepth;
    uint256 public forAnotherReceiver;
    uint256 public notOnAnEntryOfTheQuest;
    uint256 public throughADisabledLink;
    uint256 public managerLinkFromAnotherAccount;
    uint256 public redemptions;
    uint256 public offTheDefaultCurve;
    /// @notice Clean votes the state allowed when they were cast, own and delegated, and those of
    ///         them the enforcer refused (ghost; the ADRs say none).
    uint256 public openOwnVotes;
    uint256 public openDelegatedVotes;
    uint256 public refusedWhileOpen;
    /// @notice Accepted delegated votes that broke a delegated rule (ghosts; ADR 0005 says none).
    uint256 public delegatedAboveTheCap;
    uint256 public delegatedOnAnotherSchedule;
    uint256 public delegatedOnAnUnheldSchedule;
    uint256 public delegatedOutsideTheWindow;
    /// @notice Flags set twice, cleared, or moved by anything but a delegated vote through a
    ///         delegation (ghost; ADRs 0004 and 0033 say none).
    uint256 public flagsOffTheDelegatedPath;
    /// @notice Accepted delegated votes through the manager link with no enforced link below it,
    ///         and records of a link left once its redemption ends (ghosts; ADR 0167 says none).
    uint256 public acceptedWithoutEnforcer;
    uint256 public recordsLeftOver;
    /// @notice Accepted votes per path: own votes, delegated votes through a delegation, and
    ///         delegated votes checked on the manager link at the root of their chain.
    uint256 public ownVotes;
    uint256 public delegatedVotes;
    uint256 public managerLinkVotes;
    /// @notice Upgrades, whether one extended the layout, and the value its setup wrote.
    uint256 public upgrades;
    bool public layoutExtended;
    uint256 public appendedMarker;
    /// @notice The error of the last refused vote, zero after an accepted one.
    bytes4 public lastRefusal;

    constructor(
        MockMultiVault _vault,
        QuestVoteEnforcer _enforcer,
        DelegationManagerMock _delegationManager,
        address _owner,
        address _timelock,
        address _pauser,
        address[2] memory _admins,
        bytes32[3] memory _quests,
        bytes32 _entry
    ) {
        vault = _vault;
        enforcer = _enforcer;
        delegationManager = _delegationManager;
        owner = _owner;
        timelock = _timelock;
        pauser = _pauser;
        admins = _admins;
        quests = _quests;
        entry = _entry;
        bestOf = _enforcer.BEST_OF_ID();
        subdomainOf = _enforcer.SUBDOMAIN_OF_ID();
        isDomainOf = _enforcer.IS_DOMAIN_OF_ID();
        dao = _enforcer.DAO_ID();
        collection = _enforcer.COLLECTION_ID();
        wallet = makeAddr("wallet");
        votingAccount = _enforcer.votingAccountOf(wallet);
        walletManager = makeAddr("walletManager");
        delegate = makeAddr("delegate");
        subDelegate = makeAddr("subDelegate");
        thief = makeAddr("thief");
        strangerVotingAccount = makeAddr("strangerVotingAccount");
        hashes = [
            keccak256("delegation 0"), keccak256("delegation 1"), keccak256("delegation 2"), keccak256("delegation 3")
        ];
        links = [keccak256("delegate link 0"), keccak256("delegate link 1")];
    }

    /// @notice Moves the clock: mostly inside admin 0's or admin 1's window, so accepted votes
    ///         recur, and one call in four anywhere from before the start to after the end.
    function warp(uint256 seed) external {
        uint256 roll_ = _roll(seed) % 4;
        if (roll_ == 0) vm.warp(bound(seed, START - 2 days, LATER_END + 2 days));
        else if (roll_ == 1) vm.warp(bound(seed, LATER_START + OPENS, LATER_END - CLOSES));
        else vm.warp(bound(seed, START + OPENS, END - CLOSES));
    }

    /// @notice The owner lists or delists one admin, delisting on one call in ten.
    function setAdminListed(uint256 seed) external {
        address admin_ = admins[seed % 2];
        bool listed_ = _roll(seed) % 10 != 0;
        if (enforcer.isAdmin(admin_) == listed_) return;
        vm.prank(owner);
        enforcer.setAdmin(admin_, listed_);
    }

    /// @notice A delegate revokes everything, which disables its delegate link for good (spec ADR
    ///         0039), on one call in sixteen. On another one in sixteen, a delegate whose link is
    ///         disabled signs a new manager link, and the linked delegations' terms name it from
    ///         then on. The framework would need the owner to sign them again, each with a new
    ///         hash (spec ADR 0039); the handler keeps their hashes, which its oracle allows, since
    ///         it reads the use flags per hash and quest.
    function disableLink(uint256 seed) external {
        uint256 roll_ = _roll(seed) % 16;
        uint256 link_ = seed % 2;
        if (roll_ == 0) {
            delegationManager.disable(links[link_]);
        } else if (roll_ == 1 && delegationManager.disabledDelegations(links[link_])) {
            links[link_] = keccak256(abi.encode(links[link_]));
        }
    }

    /// @notice The vault's default curve moves to another one on one call in ten (spec ADR 0128).
    ///         The admins hold their dates and the tree's links on curve 1 only, so while the
    ///         default is 2 no vote counts, own votes included (spec ADRs 0121, 0154).
    function setCurve(uint256 seed) external {
        vault.setDefaultCurveId(_roll(seed) % 10 == 0 ? 2 : 1);
    }

    /// @notice The Safe's powers: the pauser pauses on one call in twenty, and on one call in six
    ///         the Timelock upgrades to a version that extends the layout (once), on another one in
    ///         six to the same code.
    function govern(uint256 seed) external {
        uint256 roll_ = _roll(seed);
        bool paused_ = roll_ % 20 == 0;
        if (enforcer.paused() != paused_) {
            vm.prank(pauser);
            if (paused_) enforcer.pause();
            else enforcer.unpause();
        }
        uint256 upgrade_ = (roll_ >> 8) % 6;
        if (upgrade_ == 0 && !layoutExtended) {
            QuestVoteEnforcerV3Mock version_ = new QuestVoteEnforcerV3Mock();
            appendedMarker = roll_ | 1;
            appendedSlot = bytes32(uint256(NAMESPACE) + version_.APPENDED_OFFSET());
            vm.prank(timelock);
            enforcer.upgradeToAndCall(
                address(version_), abi.encodeCall(QuestVoteEnforcerV3Mock.initializeV3, (appendedMarker))
            );
            layoutExtended = true;
            ++upgrades;
        } else if (upgrade_ == 1) {
            // Deployed before the prank, which the next call, a deployment too, would take.
            address sameCode_ = address(new QuestVoteEnforcer());
            vm.prank(timelock);
            enforcer.upgradeToAndCall(sameCode_, "");
            ++upgrades;
        }
    }

    /// @notice A vote drawn from two seeds, a value and a link seed, with at most one fault.
    function vote(uint256 shape, uint256 choice, uint256 value, uint256 link) external {
        _cast(_drawFrom(_roll(shape), _roll(choice), value, link));
    }

    /// @notice The same vote: with `voteOnceMore`, the fuzzer draws a vote three times as often as
    ///         each other action.
    function voteAgain(uint256 shape, uint256 choice, uint256 value, uint256 link) external {
        _cast(_drawFrom(_roll(shape), _roll(choice), value, link));
    }

    /// @notice The same vote, the third time.
    function voteOnceMore(uint256 shape, uint256 choice, uint256 value, uint256 link) external {
        _cast(_drawFrom(_roll(shape), _roll(choice), value, link));
    }

    /// @notice A vote a test writes; the campaign does not call it.
    function voteWith(Draw calldata draw) external {
        _cast(draw);
    }

    /// @notice Whether every flag equals its ghost, through the getter and on the raw slot, which
    ///         no later version's getter can hide.
    function flagsMatchGhost() external view returns (bool) {
        bytes32 managerSlot_ =
            keccak256(abi.encode(address(delegationManager), bytes32(uint256(NAMESPACE) + USED_SLOT)));
        for (uint256 h; h < 4; ++h) {
            bytes32 hashSlot_ = keccak256(abi.encode(hashes[h], managerSlot_));
            for (uint256 q; q < 3; ++q) {
                bool ghost_ = ghostUsed[hashes[h]][quests[q]];
                if (enforcer.isUsed(address(delegationManager), hashes[h], quests[q]) != ghost_) return false;
                bytes32 slot_ = keccak256(abi.encode(quests[q], hashSlot_));
                if ((vm.load(address(enforcer), slot_) != bytes32(0)) != ghost_) return false;
            }
        }
        return true;
    }

    /// @notice Whether the member the layout-extending version wrote still holds its value.
    function appendedMemberKept() external view returns (bool) {
        return !layoutExtended || uint256(vm.load(address(enforcer), appendedSlot)) == appendedMarker;
    }

    function _roll(uint256 seed) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(seed)));
    }

    function _drawFrom(uint256 _shape, uint256 _choice, uint256 _value, uint256 _link)
        internal
        pure
        returns (Draw memory draw_)
    {
        draw_.kind = Kind(_shape % 3);
        draw_.delegation = uint8((_shape >> 8) % 4);
        draw_.quest = uint8((_shape >> 16) % 2);
        draw_.domain = Domain((_shape >> 24) % 3);
        draw_.against = (_shape >> 40) % 4 == 0;
        draw_.scheduleAdmin = draw_.quest == 0 && (_choice >> 16) % 4 == 0 ? 1 : 0;
        draw_.redeemer = Redeemer((_choice >> 40) % 4);
        // Half the manager links are redeemed by the wallet's manager, so own votes recur.
        if (draw_.kind == Kind.ManagerLink && (_choice >> 48) % 2 == 0) draw_.redeemer = Redeemer.Manager;
        // Ten votes in twenty-seven carry no fault, the others one of the seventeen.
        uint256 fault_ = (_choice >> 56) % 27;
        draw_.fault = fault_ < 10 ? Fault.None : Fault(fault_ - 9);
        draw_.value = _value % (CAP + 1);
        // forge-lint: disable-next-line(unsafe-typecast) - the remainder is 0 or 1
        draw_.link = uint8(_link % 2);
        draw_.tree = (_shape >> 48) % 2 == 0;
        // forge-lint: disable-next-line(unsafe-typecast) - 2 to 8
        draw_.depth = uint8(2 + (_shape >> 56) % 7);
        // forge-lint: disable-next-line(unsafe-typecast) - the remainder is 0 or 1
        draw_.hopAdmin = uint8((_choice >> 64) % 2);
    }

    function _cast(Draw memory _draw) internal {
        Vote memory vote_;
        vote_.kind = _draw.kind;
        vote_.hash = hashes[_draw.delegation];
        vote_.quest = _draw.quest;
        vote_.domain = _domain(_draw.domain, _draw.quest);
        vote_.receiver = wallet;
        vote_.termId = _entryTerm(_draw.quest, _draw.against);
        (, vote_.curve) = vault.getBondingCurveConfig();
        vote_.value = _draw.value;
        vote_.startsAdmin = _draw.scheduleAdmin;
        vote_.endsAdmin = _draw.scheduleAdmin;
        // A manager link is the voting account's; a delegation, its delegation manager's.
        vote_.delegator = _draw.kind == Kind.ManagerLink ? votingAccount : walletManager;
        vote_.redeemer = _redeemer(_draw.redeemer);
        vote_.link = links[_draw.link];
        vote_.tree = _draw.tree;
        vote_.maxDepth = _draw.depth;
        vote_.hopAdmin = _draw.hopAdmin;
        vote_.clean = _draw.fault == Fault.None;
        _inject(vote_, _draw);
        _run(vote_);
    }

    function _inject(Vote memory _vote, Draw memory _draw) internal view {
        Fault fault_ = _draw.fault;
        if (fault_ == Fault.OtherQuestDomain) {
            _vote.domain = quests[1 - _vote.quest];
        } else if (fault_ == Fault.UnknownDomain) {
            _vote.domain = keccak256("not a domain");
        } else if (fault_ == Fault.Proposal) {
            _vote.quest = PROPOSAL;
            _vote.domain = _domain(_draw.domain, PROPOSAL);
            _vote.termId = _entryTerm(PROPOSAL, _draw.against);
        } else if (fault_ == Fault.OtherReceiver) {
            _vote.receiver = thief;
        } else if (fault_ == Fault.NotAnEntry) {
            _vote.termId = keccak256("not an entry");
        } else if (fault_ == Fault.OtherCurve) {
            ++_vote.curve;
        } else if (fault_ == Fault.AboveTheCap) {
            _vote.value = CAP + 1 + (_vote.value % CAP);
        } else if (fault_ == Fault.Redemption) {
            _vote.redeem = true;
        } else if (fault_ == Fault.TwoAdmins) {
            _vote.endsAdmin = 1 - _vote.startsAdmin;
        } else if (fault_ == Fault.AnotherVotingAccount) {
            _vote.delegator = strangerVotingAccount;
        } else if (fault_ == Fault.AnotherAdminsSchedule) {
            _vote.startsAdmin = 1 - _vote.startsAdmin;
            _vote.endsAdmin = _vote.startsAdmin;
        } else if (fault_ == Fault.TermOfAnotherQuest) {
            _vote.quest = 1 - _vote.quest;
        } else if (fault_ == Fault.UnheldSchedule) {
            _vote.unheld = true;
        } else if (fault_ == Fault.PathBelowTheDao) {
            _vote.shortPath = true;
        } else if (fault_ == Fault.UnlistedHopAdmin) {
            _vote.strangerHop = true;
        } else if (fault_ == Fault.BeyondItsDepth) {
            _vote.tree = true;
            _vote.maxDepth = 0;
            if (_vote.domain == quests[_vote.quest]) _vote.domain = collection;
        } else if (fault_ == Fault.Unenforced) {
            _vote.unenforced = true;
        }
    }

    function _run(Vote memory _vote) internal {
        Before memory before_;
        before_.paused = enforcer.paused();
        before_.linkDisabled = _vote.kind == Kind.LinkedDelegation && delegationManager.disabledDelegations(_vote.link);
        before_.flag = enforcer.isUsed(address(delegationManager), _vote.hash, quests[_vote.quest]);
        before_.adminListed = enforcer.isAdmin(admins[_named(_vote, _vote.startsAdmin)]);
        (, before_.defaultCurve) = vault.getBondingCurveConfig();
        before_.hopAdminListed = enforcer.isAdmin(admins[_vote.hopAdmin]);
        before_.linksHeld = _holdsTheLinks(_vote.quest, admins[_vote.hopAdmin], before_.defaultCurve);
        bool open_ = _vote.clean && _stateAllows(_vote, before_);
        if (open_ && _isOwn(_vote)) ++openOwnVotes;
        else if (open_) ++openDelegatedVotes;
        if (!_hook(_vote)) {
            if (open_) ++refusedWhileOpen;
            return;
        }
        _checkEveryVote(_vote, before_);
        _checkThePath(_vote, before_);
    }

    /// Whether the state, read before the hook, lets a clean vote through: no pause, a listed hop
    /// admin who holds both links of the quest's path on the default curve (spec ADRs 0150, 0154),
    /// and for a delegated vote a live delegate link, a delegation not yet used on the quest, a
    /// listed admin who holds both dates on the default curve, and the clock inside that admin's
    /// window (spec ADRs 0004, 0005, 0039, 0110, 0121). An own vote needs only the first two (spec
    /// ADR 0033).
    function _stateAllows(Vote memory _vote, Before memory _before) internal view returns (bool) {
        if (_before.paused) return false;
        if (!_before.hopAdminListed || !_before.linksHeld) return false;
        if (_isOwn(_vote)) return true;
        if (_before.linkDisabled || (_vote.kind != Kind.ManagerLink && _before.flag)) return false;
        if (!_before.adminListed || !_holdsOnTheDefaultCurve(_vote, _before.defaultCurve)) return false;
        uint256 start_ = _startOf(_vote.startsAdmin, _vote.quest);
        uint256 end_ = _endOf(_vote.startsAdmin, _vote.quest);
        // forge-lint: disable-next-line(block-timestamp) - the prediction mirrors the enforcer's window rule
        return block.timestamp >= start_ + OPENS && block.timestamp + CLOSES <= end_;
    }

    /// An own vote is the wallet's manager redeeming the manager link (spec ADR 0033).
    function _isOwn(Vote memory _vote) internal view returns (bool) {
        return _vote.kind == Kind.ManagerLink && _vote.redeemer == walletManager;
    }

    /// Runs the hook as the DelegationManager; true when it accepts. A delegated vote through the
    /// manager link stands at the root of a chain whose link below, signed by the wallet's manager,
    /// ran its hook first: the handler writes the record that link's hook leaves, the hash of the
    /// redeemer and the vote (spec ADRs 0167, 0169), unless the vote's fault takes the enforcer off
    /// it. The afterHooks of both links follow, as the DelegationManager runs them once the
    /// execution is done.
    function _hook(Vote memory _vote) internal returns (bool accepted_) {
        bytes memory terms_ = _terms(_vote);
        bytes memory execution_ = _execution(_vote);
        bytes memory args_ = _args(_vote);
        if (_vote.kind == Kind.ManagerLink && !_isOwn(_vote) && !_vote.unenforced) {
            vm.store(
                address(enforcer), _checkedSlot(walletManager), keccak256(abi.encodePacked(_vote.redeemer, execution_))
            );
        }
        vm.prank(address(delegationManager));
        try enforcer.beforeHook(
            terms_, args_, ModeLib.encodeSimpleSingle(), execution_, _vote.hash, _vote.delegator, _vote.redeemer
        ) {
            lastRefusal = bytes4(0);
            accepted_ = true;
        } catch (bytes memory reason_) {
            // forge-lint: disable-next-line(unsafe-typecast) - an error's selector is its first four bytes
            lastRefusal = bytes4(reason_);
        }
        // A refused hook reverts the whole redemption, which leaves no record either.
        address[2] memory delegators_ = [_vote.delegator, walletManager];
        for (uint256 i_; i_ < 2; ++i_) {
            vm.prank(address(delegationManager));
            enforcer.afterHook(
                terms_, args_, ModeLib.encodeSimpleSingle(), execution_, _vote.hash, delegators_[i_], _vote.redeemer
            );
            if (vm.load(address(enforcer), _checkedSlot(delegators_[i_])) != bytes32(0)) ++recordsLeftOver;
        }
    }

    /// The raw slot of `checkedLink[delegationManager][_delegator]`.
    function _checkedSlot(address _delegator) internal view returns (bytes32) {
        bytes32 byManager_ =
            keccak256(abi.encode(address(delegationManager), bytes32(uint256(NAMESPACE) + CHECKED_SLOT)));
        return keccak256(abi.encode(_delegator, byManager_));
    }

    /// The rules every accepted vote keeps, own or delegated (spec ADRs 0005, 0031, 0033, 0039,
    /// 0110, 0128, 0129, 0134, 0150, 0153, 0154).
    function _checkEveryVote(Vote memory _vote, Before memory _before) internal {
        if (_before.paused) ++acceptedWhilePaused;
        if (_vote.domain != dao && _vote.domain != collection && _vote.domain != quests[_vote.quest]) {
            ++outsideTheDomain;
        }
        if (_vote.quest == PROPOSAL) ++onAProposal;
        if (!_before.hopAdminListed || !_before.linksHeld || _vote.strangerHop || _vote.shortPath) ++offTheTree;
        if (_vote.tree && _depthOf(_vote) > _vote.maxDepth) ++beyondTheDepth;
        if (_vote.receiver != wallet) ++forAnotherReceiver;
        if (_vote.termId != _entryTerm(_vote.quest, false) && _vote.termId != _entryTerm(_vote.quest, true)) {
            ++notOnAnEntryOfTheQuest;
        }
        if (_before.linkDisabled) ++throughADisabledLink;
        if (_vote.kind == Kind.ManagerLink && _vote.delegator != votingAccount) ++managerLinkFromAnotherAccount;
        if (_vote.redeem) ++redemptions;
        if (_vote.curve != _before.defaultCurve) ++offTheDefaultCurve;
    }

    /// An own vote is the wallet's manager redeeming the manager link; every other redeemer, the
    /// wallet included, is a delegate, held to the cap and to the window of the admin its
    /// witnesses name, who holds both dates on the default curve (spec ADRs 0005, 0033, 0121,
    /// 0129). Only a delegated vote through a delegation sets a flag, once per quest (spec ADRs
    /// 0004, 0033).
    function _checkThePath(Vote memory _vote, Before memory _before) internal {
        bool own_ = _isOwn(_vote);
        if (own_) {
            ++ownVotes;
        } else {
            if (_vote.kind == Kind.ManagerLink) ++managerLinkVotes;
            else ++delegatedVotes;
            if (_vote.kind == Kind.ManagerLink && _vote.unenforced) ++acceptedWithoutEnforcer;
            if (_vote.value > CAP) ++delegatedAboveTheCap;
            if (_vote.startsAdmin != _vote.endsAdmin || !_before.adminListed) ++delegatedOnAnotherSchedule;
            if (!_holdsOnTheDefaultCurve(_vote, _before.defaultCurve)) ++delegatedOnAnUnheldSchedule;
            uint256 start_ = _startOf(_vote.startsAdmin, _vote.quest);
            uint256 end_ = _endOf(_vote.startsAdmin, _vote.quest);
            // forge-lint: disable-next-line(block-timestamp) - the ghost mirrors the enforcer's window rule
            if (start_ == 0 || block.timestamp < start_ + OPENS || block.timestamp + CLOSES > end_) {
                ++delegatedOutsideTheWindow;
            }
        }
        bool flag_ = enforcer.isUsed(address(delegationManager), _vote.hash, quests[_vote.quest]);
        if (!own_ && _vote.kind != Kind.ManagerLink) {
            if (_before.flag || !flag_) ++flagsOffTheDelegatedPath;
            ghostUsed[_vote.hash][quests[_vote.quest]] = true;
        } else if (flag_ != _before.flag) {
            ++flagsOffTheDelegatedPath;
        }
    }

    function _terms(Vote memory _vote) internal view returns (bytes memory) {
        if (_vote.tree) {
            address manager_ = _vote.kind == Kind.ManagerLink ? walletManager : address(0);
            bytes32 link_ = _vote.kind == Kind.LinkedDelegation ? _vote.link : bytes32(0);
            return abi.encode(wallet, _vote.domain, CAP, manager_, link_, _vote.maxDepth, bytes32(0));
        }
        if (_vote.kind == Kind.Delegation) return abi.encode(wallet, _vote.domain, CAP);
        if (_vote.kind == Kind.LinkedDelegation) return abi.encode(wallet, _vote.domain, CAP, address(0), _vote.link);
        return abi.encode(wallet, _vote.domain, CAP, walletManager);
    }

    function _execution(Vote memory _vote) internal view returns (bytes memory) {
        if (_vote.redeem) {
            return abi.encodePacked(
                address(vault),
                uint256(0),
                abi.encodeCall(IMultiVault.redeem, (_vote.receiver, _vote.termId, _vote.curve, 1, 0))
            );
        }
        return abi.encodePacked(
            address(vault),
            _vote.value,
            abi.encodeCall(IMultiVault.deposit, (_vote.receiver, _vote.termId, _vote.curve, 0))
        );
    }

    /// The args of the vote, with the path from the quest up to the DAO, its hop admin at each hop
    /// (spec ADR 0154).
    function _args(Vote memory _vote) internal view returns (bytes memory) {
        bytes32[] memory entries_ = new bytes32[](1);
        entries_[0] = entry;
        bytes32[] memory path_ = new bytes32[](_vote.shortPath ? 1 : 2);
        path_[0] = collection;
        if (!_vote.shortPath) path_[1] = dao;
        address[] memory hopAdmins_ = new address[](path_.length);
        for (uint256 i_; i_ < path_.length; ++i_) {
            hopAdmins_[i_] = admins[_vote.hopAdmin];
        }
        if (_vote.strangerHop) hopAdmins_[0] = thief;
        return abi.encode(
            QuestVoteEnforcer.Args({
                sessionId: quests[_vote.quest],
                entryIds: entries_,
                startsOn: _witness(_startOf(_vote.startsAdmin, _vote.quest), 1, _named(_vote, _vote.startsAdmin)),
                endsOn: _witness(_endOf(_vote.endsAdmin, _vote.quest), 2, _named(_vote, _vote.endsAdmin)),
                path: path_,
                hopAdmins: hopAdmins_,
                proofs: new bytes32[][](0)
            })
        );
    }

    /// Whether `_holder` holds both links of the quest's path, `(quest, is subdomain of, quests)`
    /// and `(quests, is domain of, DAO)`, each a positive triple, on `_curve`.
    function _holdsTheLinks(uint256 _quest, address _holder, uint256 _curve) internal view returns (bool) {
        bytes32 below_ = vault.calculateTripleId(quests[_quest], subdomainOf, collection);
        bytes32 top_ = vault.calculateTripleId(collection, isDomainOf, dao);
        return _holds(below_, _holder, _curve) && _holds(top_, _holder, _curve);
    }

    function _holds(bytes32 _link, address _holder, uint256 _curve) internal view returns (bool) {
        // The vault's `getVaultType` reverts on an unknown id, so existence comes first.
        return vault.isTermCreated(_link) && vault.getVaultType(_link) == 1 && vault.getShares(_holder, _link, _curve) > 0;
    }

    /// How many hops above the quest the vote's domain lies on its path.
    function _depthOf(Vote memory _vote) internal view returns (uint256) {
        if (_vote.domain == quests[_vote.quest]) return 0;
        if (_vote.domain == collection) return 1;
        if (_vote.domain == dao) return 2;
        return type(uint256).max;
    }

    /// The admin's date, or a date no atom holds when the admin holds none on the quest.
    function _witness(uint256 _date, uint256 _missing, uint256 _admin)
        internal
        view
        returns (QuestVoteEnforcer.ScheduleWitness memory)
    {
        return QuestVoteEnforcer.ScheduleWitness({
            timestamp: bytes(vm.toString(_date == 0 ? _missing : _date)), admin: admins[_admin]
        });
    }

    /// The admin a witness names for the dates of `_datesAdmin`.
    function _named(Vote memory _vote, uint256 _datesAdmin) internal pure returns (uint256) {
        return _vote.unheld ? 1 - _datesAdmin : _datesAdmin;
    }

    /// Whether the admins the witnesses name hold the dates they carry, each on its schedule
    /// triple, on the default curve read before the hook (spec ADR 0121).
    function _holdsOnTheDefaultCurve(Vote memory _vote, uint256 _curve) internal view returns (bool) {
        uint256 start_ = _startOf(_vote.startsAdmin, _vote.quest);
        uint256 end_ = _endOf(_vote.endsAdmin, _vote.quest);
        if (start_ == 0 || end_ == 0) return false;
        address startsHolder_ = admins[_named(_vote, _vote.startsAdmin)];
        address endsHolder_ = admins[_named(_vote, _vote.endsAdmin)];
        return vault.getShares(startsHolder_, _scheduleTriple(_vote.quest, "starts_on", start_), _curve) > 0
            && vault.getShares(endsHolder_, _scheduleTriple(_vote.quest, "ends_on", end_), _curve) > 0;
    }

    function _scheduleTriple(uint256 _quest, string memory _predicate, uint256 _date) internal view returns (bytes32) {
        return vault.calculateTripleId(
            quests[_quest], keccak256(bytes(_predicate)), vault.calculateAtomId(bytes(vm.toString(_date)))
        );
    }

    function _startOf(uint256 _admin, uint256 _quest) internal pure returns (uint256) {
        if (_admin == 0) return START;
        return _quest == 0 ? LATER_START : 0;
    }

    function _endOf(uint256 _admin, uint256 _quest) internal pure returns (uint256) {
        if (_admin == 0) return END;
        return _quest == 0 ? LATER_END : 0;
    }

    function _domain(Domain _domainChoice, uint256 _quest) internal view returns (bytes32) {
        if (_domainChoice == Domain.Dao) return dao;
        if (_domainChoice == Domain.Quests) return collection;
        return quests[_quest];
    }

    function _entryTerm(uint256 _quest, bool _against) internal view returns (bytes32 termId_) {
        termId_ = vault.calculateTripleId(entry, bestOf, quests[_quest]);
        if (_against) termId_ = vault.getCounterIdFromTripleId(termId_);
    }

    function _redeemer(Redeemer _redeemerChoice) internal view returns (address) {
        if (_redeemerChoice == Redeemer.Wallet) return wallet;
        if (_redeemerChoice == Redeemer.Manager) return walletManager;
        if (_redeemerChoice == Redeemer.Delegate) return delegate;
        return subDelegate;
    }
}

/// @notice The fault campaign's invariants over random call sequences, on the proxy as deployed,
///         across pauses and upgrades, one of which extends the layout (spec ADRs 0004, 0005,
///         0033, 0039, 0110, 0114, 0121, 0128, 0129, 0134), and unit tests showing that the handler
///         accepts a clean vote on every path and that each fault is refused by its own check.
contract QuestVoteEnforcerFaultsTest is StdInvariant, Test {
    QuestVoteEnforcerFaultHandler internal handler;
    QuestVoteEnforcer internal enforcer;
    DelegationManagerMock internal delegationManager;
    bytes32[LAST_SLOT + 1] internal snapshot;
    address internal owner = makeAddr("owner");
    address internal timelock = makeAddr("timelock");
    address internal pauser = makeAddr("pauser");
    address[2] internal admins;

    function setUp() public {
        MockMultiVault vault = new MockMultiVault();
        delegationManager = new DelegationManagerMock();
        bytes32 bestOf = keccak256("best of");
        bytes32 subdomainOf = keccak256("is subdomain of");
        bytes32 isDomainOf = keccak256("is domain of");
        bytes32 dao = keccak256("intuition.box");
        bytes32 collection = keccak256("Intuition.box Quest");
        bytes32 startsOn = keccak256("starts_on");
        bytes32 endsOn = keccak256("ends_on");
        vault.setTermCreated(dao, true);
        vault.setTermCreated(collection, true);
        vault.setTermCreated(isDomainOf, true);
        admins = [makeAddr("admin0"), makeAddr("admin1")];
        address[] memory listed = new address[](2);
        listed[0] = admins[0];
        listed[1] = admins[1];
        enforcer = EnforcerProxy.deploy(
            new QuestVoteEnforcer(),
            QuestVoteEnforcer.Config({
                multiVault: IMultiVault(address(vault)),
                delegationManager: IDelegationManager(address(delegationManager)),
                daoId: dao,
                collectionId: collection,
                bestOfId: bestOf,
                subdomainOfId: subdomainOf,
                isDomainOfId: isDomainOf,
                startsOnId: startsOn,
                endsOnId: endsOn,
                delegateOpens: OPENS,
                delegateCloses: CLOSES
            }),
            owner,
            timelock,
            pauser,
            listed
        );

        bytes32[3] memory quests = [keccak256("quest 0"), keccak256("quest 1"), keccak256("proposal")];
        // The tree (spec ADRs 0134, 0150): both admins hold the quests' link to the DAO and each
        // quest's link to the quests, on curve 1. The proposal is only best of the quests.
        for (uint256 a; a < 2; ++a) {
            _treeLink(vault, collection, isDomainOf, dao, admins[a]);
            _treeLink(vault, quests[0], subdomainOf, collection, admins[a]);
            _treeLink(vault, quests[1], subdomainOf, collection, admins[a]);
        }
        vault.setTermCreated(vault.calculateTripleId(quests[PROPOSAL], bestOf, collection), true);
        // Admin 0's dates on the proposal too, so only the path refuses its votes.
        for (uint256 q; q < 3; ++q) {
            _date(vault, quests[q], startsOn, START, admins[0]);
            _date(vault, quests[q], endsOn, END, admins[0]);
        }
        _date(vault, quests[0], startsOn, LATER_START, admins[1]);
        _date(vault, quests[0], endsOn, LATER_END, admins[1]);
        // Inside admin 0's window, so short sequences already reach accepted delegated votes.
        vm.warp(START + OPENS);

        handler = new QuestVoteEnforcerFaultHandler(
            vault, enforcer, delegationManager, owner, timelock, pauser, admins, quests, keccak256("entry")
        );
        for (uint256 i; i <= LAST_SLOT; ++i) {
            if (i == ADMINS_SLOT || i == USED_SLOT) continue;
            snapshot[i] = vm.load(address(enforcer), bytes32(uint256(NAMESPACE) + i));
        }
        bytes4[] memory actions = new bytes4[](8);
        actions[0] = handler.warp.selector;
        actions[1] = handler.setAdminListed.selector;
        actions[2] = handler.disableLink.selector;
        actions[3] = handler.setCurve.selector;
        actions[4] = handler.govern.selector;
        actions[5] = handler.vote.selector;
        actions[6] = handler.voteAgain.selector;
        actions[7] = handler.voteOnceMore.selector;
        targetContract(address(handler));
        targetSelector(FuzzSelector({addr: address(handler), selectors: actions}));
    }

    function _treeLink(MockMultiVault vault, bytes32 child, bytes32 predicate, bytes32 parent, address holder)
        internal
    {
        bytes32 link = vault.calculateTripleId(child, predicate, parent);
        vault.setTermCreated(link, true);
        vault.setVaultType(link, 1);
        vault.setShares(holder, link, 1, 1);
    }

    function _date(MockMultiVault vault, bytes32 quest, bytes32 predicate, uint256 timestamp, address holder) internal {
        bytes32 atom = vault.calculateAtomId(bytes(vm.toString(timestamp)));
        vault.setTermCreated(atom, true);
        bytes32 triple = vault.calculateTripleId(quest, predicate, atom);
        vault.setTermCreated(triple, true);
        vault.setVaultType(triple, 1);
        vault.setShares(holder, triple, 1, 1);
    }

    /// Every accepted vote is for the wallet, on an entry of the quest it names, a quest that is
    /// one of the quests and inside the vote's domain (spec ADRs 0005, 0031, 0134).
    function invariant_EveryVoteIsOnAnEntryOfOneOfTheQuestsInItsDomain() public view {
        assertEq(handler.outsideTheDomain(), 0, "outside the domain");
        assertEq(handler.onAProposal(), 0, "on a proposal");
        assertEq(handler.notOnAnEntryOfTheQuest(), 0, "not on an entry of the quest");
        assertEq(handler.forAnotherReceiver(), 0, "for another receiver");
    }

    /// Every accepted vote hangs from the DAO by the links a listed admin holds on the default
    /// curve, within the depth its terms sign (spec ADRs 0150, 0153, 0154).
    function invariant_EveryVoteHangsFromTheDaoWithinItsDepth() public view {
        assertEq(handler.offTheTree(), 0, "off the tree");
        assertEq(handler.beyondTheDepth(), 0, "beyond the depth");
    }

    /// Every accepted vote deposits, on the vault's default curve, whoever redeems (spec ADRs
    /// 0128, 0129).
    function invariant_EveryVoteDepositsOnTheDefaultCurve() public view {
        assertEq(handler.redemptions(), 0, "a redemption");
        assertEq(handler.offTheDefaultCurve(), 0, "off the default curve");
    }

    /// Every delegated vote, the wallet's included, keeps to the cap and to the window of the one
    /// listed admin its witnesses name, who holds both dates on the default curve (spec ADRs 0005,
    /// 0121, 0129).
    function invariant_DelegatedVotesKeepTheirLimits() public view {
        assertEq(handler.delegatedAboveTheCap(), 0, "above the cap");
        assertEq(handler.delegatedOnAnotherSchedule(), 0, "two admins or an unlisted one");
        assertEq(handler.delegatedOnAnUnheldSchedule(), 0, "dates the admin does not hold on the default curve");
        assertEq(handler.delegatedOutsideTheWindow(), 0, "outside the witnessed admin's window");
    }

    /// A delegated vote through a disabled delegate link is refused (spec ADR 0039).
    function invariant_ADisabledDelegateLinkNeverVotes() public view {
        assertEq(handler.throughADisabledLink(), 0);
    }

    /// A manager link votes only when the wallet's voting account signed it (spec ADR 0033).
    function invariant_AManagerLinkComesOnlyFromTheVotingAccount() public view {
        assertEq(handler.managerLinkFromAnotherAccount(), 0);
    }

    /// Nothing is accepted while paused (spec ADR 0110).
    function invariant_NothingIsAcceptedWhilePaused() public view {
        assertEq(handler.acceptedWhilePaused(), 0);
    }

    /// The flags are exactly the delegated uses: set only by a delegated vote through a
    /// delegation, once per quest, never cleared (spec ADRs 0004, 0033), through the getter and on
    /// the raw slot, across an upgrade that extends the layout.
    function invariant_FlagsAreExactlyTheDelegatedUses() public view {
        assertEq(handler.flagsOffTheDelegatedPath(), 0);
        assertTrue(handler.flagsMatchGhost());
    }

    /// A delegated vote through the manager link passes only on the record the enforced link below
    /// it left, and no record outlives its redemption (spec ADR 0167).
    function invariant_TheManagerLinkVotesOnlyAboveAnEnforcedLink() public view {
        assertEq(handler.acceptedWithoutEnforcer(), 0, "a manager link voted with no enforced link below");
        assertEq(handler.recordsLeftOver(), 0, "a record outlived its redemption");
    }

    /// Every setting and role survives every upgrade, and the member a later version appends
    /// keeps its value (spec ADRs 0110, 0114).
    function invariant_StorageSurvivesUpgrades() public view {
        _assertStorageKept();
        assertTrue(handler.appendedMemberKept());
    }

    /// Every clean vote the state allows is accepted, own or delegated: the enforcer refuses no
    /// vote its rules let through (spec ADRs 0004, 0005, 0033, 0039, 0110, 0121, 0129).
    function invariant_EveryVoteTheStateAllowsIsAccepted() public view {
        assertEq(handler.refusedWhileOpen(), 0, "a clean vote the state allows was refused");
    }

    /// A run reached each path its state opened. The handler can keep every delegated path closed
    /// for a whole run, by pauses, delistings, the curve on 2, disabled links, used delegations and
    /// warps, so a run in which the state never allowed a delegated vote asks for none.
    function afterInvariant() public view {
        if (handler.openDelegatedVotes() > 0) {
            assertGt(handler.delegatedVotes() + handler.managerLinkVotes(), 0, "no delegated vote accepted in this run");
        }
        if (handler.openOwnVotes() > 0) assertGt(handler.ownVotes(), 0, "no own vote accepted in this run");
    }

    /// The campaign is not vacuous: from setUp, a clean vote is accepted on every path, the
    /// wallet's delegated vote included (spec ADR 0129), and the manager link of a delegated
    /// chain reads no flag (spec ADR 0033).
    function test_HandlerAcceptsACleanVoteOnEveryPath() public {
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.None));
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.Delegate, Fault.None));
        handler.voteWith(_draw(Kind.LinkedDelegation, 1, 0, Redeemer.SubDelegate, Fault.None));
        handler.voteWith(_draw(Kind.Delegation, 2, 1, Redeemer.Wallet, Fault.None));
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Delegate, Fault.None));
        // Full terms on the DAO, at the least depth that reaches it, the path naming admin 1.
        Draw memory full = _draw(Kind.Delegation, 3, 1, Redeemer.Delegate, Fault.None);
        full.tree = true;
        full.domain = Domain.Dao;
        full.hopAdmin = 1;
        handler.voteWith(full);
        assertEq(handler.lastRefusal(), bytes4(0));
        assertEq(handler.ownVotes(), 1);
        assertEq(handler.delegatedVotes(), 4);
        assertEq(handler.managerLinkVotes(), 1);
        assertEq(handler.flagsOffTheDelegatedPath(), 0);
        assertTrue(handler.flagsMatchGhost());
        // The state allowed each of them, and each was accepted.
        assertEq(handler.openOwnVotes(), 1);
        assertEq(handler.openDelegatedVotes(), 5);
        assertEq(handler.refusedWhileOpen(), 0);
    }

    /// Each fault is refused by the check it attacks, an own vote's included, so the campaign
    /// attacks every rule.
    function test_HandlerRefusesEachFaultByItsOwnCheck() public {
        _assertRefused(
            Kind.Delegation, Redeemer.Delegate, Fault.OtherQuestDomain, QuestVoteEnforcer.DomainNotOnPath.selector
        );
        _assertRefused(
            Kind.Delegation, Redeemer.Delegate, Fault.UnknownDomain, QuestVoteEnforcer.DomainNotOnPath.selector
        );
        _assertRefused(Kind.Delegation, Redeemer.Delegate, Fault.Proposal, QuestVoteEnforcer.LinkMissing.selector);
        _assertRefused(Kind.ManagerLink, Redeemer.Manager, Fault.Proposal, QuestVoteEnforcer.LinkMissing.selector);
        _assertRefused(
            Kind.Delegation, Redeemer.Delegate, Fault.OtherReceiver, QuestVoteEnforcer.InvalidReceiver.selector
        );
        _assertRefused(Kind.Delegation, Redeemer.Delegate, Fault.NotAnEntry, QuestVoteEnforcer.NotAnEntry.selector);
        _assertRefused(Kind.ManagerLink, Redeemer.Manager, Fault.OtherCurve, QuestVoteEnforcer.CurveNotDefault.selector);
        _assertRefused(Kind.Delegation, Redeemer.Delegate, Fault.AboveTheCap, QuestVoteEnforcer.CapExceeded.selector);
        _assertRefused(
            Kind.ManagerLink, Redeemer.Manager, Fault.Redemption, QuestVoteEnforcer.DelegateCannotRedeem.selector
        );
        _assertRefused(
            Kind.Delegation, Redeemer.Wallet, Fault.TwoAdmins, QuestVoteEnforcer.ScheduleAdminsDiffer.selector
        );
        _assertRefused(
            Kind.ManagerLink,
            Redeemer.Manager,
            Fault.AnotherVotingAccount,
            QuestVoteEnforcer.ManagerLinkNotFromVotingAccount.selector
        );
        _assertRefused(
            Kind.ManagerLink,
            Redeemer.Delegate,
            Fault.AnotherAdminsSchedule,
            QuestVoteEnforcer.OutsideDelegationWindow.selector
        );
        _assertRefused(
            Kind.Delegation, Redeemer.Delegate, Fault.TermOfAnotherQuest, QuestVoteEnforcer.NotAnEntry.selector
        );
        _assertRefused(
            Kind.Delegation, Redeemer.Delegate, Fault.UnheldSchedule, QuestVoteEnforcer.ScheduleNotHeld.selector
        );
        _assertRefused(
            Kind.Delegation, Redeemer.Delegate, Fault.PathBelowTheDao, QuestVoteEnforcer.PathEndMismatch.selector
        );
        _assertRefused(
            Kind.ManagerLink, Redeemer.Manager, Fault.PathBelowTheDao, QuestVoteEnforcer.PathEndMismatch.selector
        );
        _assertRefused(Kind.Delegation, Redeemer.Delegate, Fault.UnlistedHopAdmin, QuestVoteEnforcer.NotAnAdmin.selector);
        _assertRefused(Kind.ManagerLink, Redeemer.Manager, Fault.UnlistedHopAdmin, QuestVoteEnforcer.NotAnAdmin.selector);
        _assertRefused(
            Kind.LinkedDelegation, Redeemer.SubDelegate, Fault.BeyondItsDepth, QuestVoteEnforcer.SessionTooDeep.selector
        );
        _assertRefused(Kind.ManagerLink, Redeemer.Manager, Fault.BeyondItsDepth, QuestVoteEnforcer.SessionTooDeep.selector);
        _assertRefused(
            Kind.ManagerLink, Redeemer.Delegate, Fault.Unenforced, QuestVoteEnforcer.DelegationWithoutEnforcer.selector
        );
        assertEq(handler.ownVotes() + handler.delegatedVotes() + handler.managerLinkVotes(), 0);
    }

    /// An own vote has no cap and no window (spec ADR 0033), and no link below the manager link
    /// (spec ADR 0167): above the cap, on two admins' witnesses, on another admin's schedule, on
    /// dates its admin does not hold or with no enforced link below, it is accepted.
    function test_HandlerAcceptsAnOwnVoteAboveTheCapOnAnySchedule() public {
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.AboveTheCap));
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.TwoAdmins));
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.AnotherAdminsSchedule));
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.UnheldSchedule));
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.Unenforced));
        assertEq(handler.lastRefusal(), bytes4(0));
        assertEq(handler.ownVotes(), 5);
    }

    /// The refusals that come from state: a delegation already used on the quest, a disabled
    /// delegate link, an unlisted admin and the pause.
    function test_HandlerRefusesWhatStateForbids() public {
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.Delegate, Fault.None));
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.SubDelegate, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.DelegationAlreadyUsed.selector);

        delegationManager.disable(handler.links(0));
        handler.voteWith(_draw(Kind.LinkedDelegation, 1, 0, Redeemer.SubDelegate, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.DelegateLinkDisabled.selector);

        vm.prank(owner);
        enforcer.setAdmin(admins[0], false);
        handler.voteWith(_draw(Kind.Delegation, 2, 1, Redeemer.Delegate, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.NotAnAdmin.selector);

        vm.prank(pauser);
        enforcer.pause();
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.None));
        assertEq(handler.lastRefusal(), PausableUpgradeable.EnforcedPause.selector);
        assertEq(handler.delegatedVotes(), 1);
        assertEq(handler.ownVotes(), 0);
        // Each refusal came from state the handler reads before the hook: none was allowed.
        assertEq(handler.openDelegatedVotes(), 1);
        assertEq(handler.openOwnVotes(), 0);
        assertEq(handler.refusedWhileOpen(), 0);
    }

    /// The default curve on 2 closes every path, the own one included, since the admins hold the
    /// tree's links on curve 1 (spec ADR 0154); a clock past the window closes the delegated path
    /// and leaves the own one open; the handler reads both before the hook (spec ADRs 0033, 0121).
    function test_HandlerReadsTheCurveAndTheWindowBeforeTheHook() public {
        MockMultiVault vault_ = MockMultiVault(address(enforcer.MULTI_VAULT()));
        vault_.setDefaultCurveId(2);
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.Delegate, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.LinkNotHeld.selector);
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.LinkNotHeld.selector);
        vault_.setDefaultCurveId(1);
        vm.warp(END - CLOSES + 1);
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.Delegate, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.OutsideDelegationWindow.selector);
        handler.voteWith(_draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.None));
        assertEq(handler.lastRefusal(), bytes4(0));
        assertEq(handler.openDelegatedVotes(), 0);
        assertEq(handler.openOwnVotes(), 1);
        assertEq(handler.refusedWhileOpen(), 0);
    }

    /// An own vote meets the path too (spec ADR 0154): with its hop admin delisted it is refused,
    /// and the same vote naming the other admin, who holds the same links, passes.
    function test_HandlerRefusesAnOwnVoteWhoseHopAdminIsDelisted() public {
        vm.prank(owner);
        enforcer.setAdmin(admins[1], false);
        Draw memory own = _draw(Kind.ManagerLink, 0, 0, Redeemer.Manager, Fault.None);
        own.hopAdmin = 1;
        handler.voteWith(own);
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.NotAnAdmin.selector);
        own.hopAdmin = 0;
        handler.voteWith(own);
        assertEq(handler.lastRefusal(), bytes4(0));
        assertEq(handler.ownVotes(), 1);
        assertEq(handler.openOwnVotes(), 1);
        assertEq(handler.refusedWhileOpen(), 0);
    }

    /// A clean vote the state allows and the enforcer refuses is counted, so
    /// `invariant_EveryVoteTheStateAllowsIsAccepted` sees it.
    function test_HandlerCountsARefusalOfAVoteTheStateAllows() public {
        vm.mockCallRevert(address(enforcer), abi.encodeWithSelector(QuestVoteEnforcer.beforeHook.selector), "");
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.Delegate, Fault.None));
        assertEq(handler.openDelegatedVotes(), 1);
        assertEq(handler.refusedWhileOpen(), 1);
    }

    /// A delegate whose link is disabled signs a new manager link: the handler's linked delegations
    /// name the new one and vote again, standing for the delegations the owner signs anew, and the
    /// old link stays disabled (spec ADR 0039).
    function test_HandlerReplacesADisabledLink() public {
        bytes32 old_ = handler.links(0);
        handler.disableLink(_seedWhere(0, 0));
        assertTrue(delegationManager.disabledDelegations(old_));
        handler.voteWith(_draw(Kind.LinkedDelegation, 1, 0, Redeemer.SubDelegate, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.DelegateLinkDisabled.selector);
        handler.disableLink(_seedWhere(1, 0));
        assertTrue(handler.links(0) != old_, "the disabled link was not replaced");
        assertTrue(delegationManager.disabledDelegations(old_));
        handler.voteWith(_draw(Kind.LinkedDelegation, 1, 0, Redeemer.SubDelegate, Fault.None));
        assertEq(handler.lastRefusal(), bytes4(0));
        assertEq(handler.refusedWhileOpen(), 0);
    }

    /// Both upgrades are reached: the one that extends the layout and the one to the same code
    /// keep every setting, role and flag, the first writes only its own member, and votes go on
    /// through both (spec ADRs 0110, 0114).
    function test_HandlerUpgradesBothWays() public {
        assertEq(snapshot[LAST_SLOT], enforcer.IS_DOMAIN_OF_ID());
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.Delegate, Fault.None));
        // `govern`'s hashed seed 1 extends the layout and does not pause.
        handler.govern(1);
        assertTrue(handler.layoutExtended());
        assertEq(handler.upgrades(), 1);
        assertTrue(handler.appendedMemberKept());
        _assertStorageKept();
        assertTrue(handler.flagsMatchGhost());
        handler.voteWith(_draw(Kind.Delegation, 1, 0, Redeemer.Delegate, Fault.None));
        assertEq(handler.delegatedVotes(), 2);
        handler.voteWith(_draw(Kind.Delegation, 0, 0, Redeemer.Delegate, Fault.None));
        assertEq(handler.lastRefusal(), QuestVoteEnforcer.DelegationAlreadyUsed.selector);
        // `govern`'s hashed seed 4 upgrades to the same code and does not pause.
        handler.govern(4);
        assertEq(handler.upgrades(), 2);
        assertTrue(handler.appendedMemberKept());
        _assertStorageKept();
        handler.voteWith(_draw(Kind.Delegation, 2, 0, Redeemer.Delegate, Fault.None));
        assertEq(handler.delegatedVotes(), 3);
        assertTrue(handler.flagsMatchGhost());
    }

    function _draw(Kind kind, uint8 delegation, uint8 quest, Redeemer redeemer, Fault fault)
        internal
        pure
        returns (Draw memory)
    {
        return Draw({
            kind: kind,
            delegation: delegation,
            quest: quest,
            domain: Domain.Quests,
            against: false,
            scheduleAdmin: 0,
            redeemer: redeemer,
            fault: fault,
            value: 0.5 ether,
            link: 0,
            tree: false,
            depth: 2,
            hopAdmin: 0
        });
    }

    /// A seed `disableLink` hashes to `_roll` modulo 16 and that names link `_link`.
    function _seedWhere(uint256 _roll, uint256 _link) internal pure returns (uint256 seed_) {
        while (uint256(keccak256(abi.encode(seed_))) % 16 != _roll || seed_ % 2 != _link) {
            ++seed_;
        }
    }

    /// Votes once with the fault, on delegation 3 and quest 0, and checks the error.
    function _assertRefused(Kind kind, Redeemer redeemer, Fault fault, bytes4 error) internal {
        handler.voteWith(_draw(kind, 3, 0, redeemer, fault));
        assertEq(handler.lastRefusal(), error);
    }

    function _assertStorageKept() internal view {
        for (uint256 i; i <= LAST_SLOT; ++i) {
            if (i == ADMINS_SLOT || i == USED_SLOT) continue;
            assertEq(vm.load(address(enforcer), bytes32(uint256(NAMESPACE) + i)), snapshot[i]);
        }
        assertEq(enforcer.owner(), owner);
        assertEq(enforcer.timelock(), timelock);
        assertEq(enforcer.pauser(), pauser);
    }
}
