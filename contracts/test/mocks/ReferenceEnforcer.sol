// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {UUPSUpgradeable} from "@openzeppelin/contracts/proxy/utils/UUPSUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

/// @title ReferenceEnforcerV1
/// @notice A minimal upgradeable stand-in for `QuestVoteEnforcer` for the proxy review reference
///         tests (`test/UpgradeReference.t.sol`). Not a production contract: it carries only the
///         pieces the ADR's test list needs — a timelock-only upgrade right, the `_used` flag,
///         and the initializer guards. Slot positions are part of the contract: the layout test
///         pins them, and an upgrade that moves them fails CI (`forge inspect storage-layout`).
contract ReferenceEnforcerV1 is UUPSUpgradeable, Initializable {
    error NotTimelock(address caller);
    error ZeroTimelock();
    error AlreadyUsed(address manager, bytes32 delegationHash, bytes32 questId);

    /// @dev Slot 0. OZ 5 keeps its own state in ERC-7201 namespaces, so the custom variables
    ///      start at slot 0. Any layout change here must be reflected in the ADR's layout diff.
    address public timelock;

    /// @dev Slot 1: one flag per (manager, delegation hash, quest), as in the fixed enforcer.
    ///      Append-only: an upgrade must not repack or move it.
    mapping(address => mapping(bytes32 => mapping(bytes32 => bool))) public used;

    constructor() {
        _disableInitializers();
    }

    function initialize(address timelock_) external initializer {
        if (timelock_ == address(0)) revert ZeroTimelock();
        timelock = timelock_;
    }

    /// @dev The fixed enforcer's flag write, minus the vault reads: first use marks, re-marks revert.
    function markUsed(bytes32 delegationHash, bytes32 questId) external {
        if (used[msg.sender][delegationHash][questId]) revert AlreadyUsed(msg.sender, delegationHash, questId);
        used[msg.sender][delegationHash][questId] = true;
    }

    function isUsed(address manager, bytes32 delegationHash, bytes32 questId) external view returns (bool) {
        return used[manager][delegationHash][questId];
    }

    /// @dev Review note requirement 1: only the Timelock upgrades. Any other caller — the Safe
    ///      directly, the owner, anyone — reverts, so the delay is not theater.
    function _authorizeUpgrade(address) internal override {
        if (msg.sender != timelock) revert NotTimelock(msg.sender);
    }
}

/// @title ReferenceEnforcerV2
/// @notice An INDEPENDENT implementation contract (not inheriting V1) whose layout matches V1
///         exactly — the same variables, in the same order, in the same slots — plus one new
///         feature after the pinned layout. This is the shape a real upgrade must take: the new
///         logic never touches the storage the old delegations depend on.
contract ReferenceEnforcerV2 is UUPSUpgradeable, Initializable {
    error NotTimelock(address caller);
    error AlreadyUsed(address manager, bytes32 delegationHash, bytes32 questId);

    // Layout pinned by the review note's reference mock: identical to V1, slots 0 and 1.
    address public timelock;
    mapping(address => mapping(bytes32 => mapping(bytes32 => bool))) public used;

    // V2-only state, appended after the pinned layout.
    mapping(address => uint256) public extraVotes;

    constructor() {
        _disableInitializers();
    }

    function markUsed(bytes32 delegationHash, bytes32 questId) external {
        if (used[msg.sender][delegationHash][questId]) revert AlreadyUsed(msg.sender, delegationHash, questId);
        used[msg.sender][delegationHash][questId] = true;
    }

    function isUsed(address manager, bytes32 delegationHash, bytes32 questId) external view returns (bool) {
        return used[manager][delegationHash][questId];
    }

    /// @dev The one thing V2 adds: a new counter, in new storage.
    function addExtraVote(uint256 n) external {
        extraVotes[msg.sender] += n;
    }

    function _authorizeUpgrade(address) internal override {
        if (msg.sender != timelock) revert NotTimelock(msg.sender);
    }
}
