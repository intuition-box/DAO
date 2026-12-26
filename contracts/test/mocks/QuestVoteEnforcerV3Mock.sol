// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";

/// @notice A later version that extends the layout as a real one must (spec ADR 0114): its setup,
///         guarded as `QuestVoteEnforcerV2Mock.initializeV2` is, writes a member appended after
///         the last one (`subdomainOfId`, offset 12), so at offset 13.
contract QuestVoteEnforcerV3Mock is QuestVoteEnforcer {
    /// @notice The offset in the enforcer's namespace of the member this version appends.
    uint256 public constant APPENDED_OFFSET = 13;
    /// @dev The enforcer's namespace, `STORAGE_LOCATION` of the parent, which keeps it private.
    bytes32 private constant NAMESPACE = 0x50f8e1063597247dabef0b58ece0d81fcb066aeac7bef7646176dc0d59b2ba00;

    /// @notice Writes the appended member, once, inside the scheduled `upgradeToAndCall`.
    /// @param _marker The value to write.
    function initializeV3(uint256 _marker) external reinitializer(3) {
        // The Timelock is the caller of `upgradeToAndCall`, which delegatecalls this setup.
        if (msg.sender != this.timelock()) revert NotTheTimelock(msg.sender);
        bytes32 slot_ = bytes32(uint256(NAMESPACE) + APPENDED_OFFSET);
        assembly ("memory-safe") {
            sstore(slot_, _marker)
        }
    }
}
