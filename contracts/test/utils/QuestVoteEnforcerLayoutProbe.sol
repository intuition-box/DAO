// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";

/// @notice Holds the enforcer's ERC-7201 struct as plain storage, so that `forge inspect
///         QuestVoteEnforcerLayoutProbe storageLayout` lists its members with their slots, offsets
///         and types, which the enforcer's own layout cannot show (spec ADR 0118). Never deployed:
///         `storage-layout/check.sh` diffs its layout with the committed baseline.
contract QuestVoteEnforcerLayoutProbe {
    QuestVoteEnforcer.QuestVoteEnforcerStorage internal namespace;
}
