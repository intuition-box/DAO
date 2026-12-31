// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

/// @notice A DelegationManager stand-in for the enforcer's hook: the `disabledDelegations` table a
///         test fills, never re-enabled, as the app never re-enables a disabled link (spec ADR
///         0039).
contract DelegationManagerMock {
    /// @notice Whether a delegation was disabled.
    mapping(bytes32 delegationHash => bool disabled) public disabledDelegations;

    /// @notice Disables a delegation for good.
    /// @param _delegationHash The delegation's hash.
    function disable(bytes32 _delegationHash) external {
        disabledDelegations[_delegationHash] = true;
    }
}
