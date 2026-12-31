// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {CaveatEnforcer} from "@delegation-framework/enforcers/CaveatEnforcer.sol";

/// @notice A version of the enforcer whose every hook passes, as a hostile or broken version the
///         Timelock ran would (spec ADR 0130): behind the proxy, only the framework's caveats on
///         the manager link still bound a vote.
contract PermissiveEnforcerMock is CaveatEnforcer, UUPSUpgradeable {
    /// @notice The only account that may upgrade away from this version.
    address public immutable UPGRADER;

    /// @notice An account other than `UPGRADER` tried to upgrade.
    error NotTheUpgrader(address account);

    /// @param upgrader The only account that may upgrade away from this version: the Timelock.
    constructor(address upgrader) {
        UPGRADER = upgrader;
    }

    /// @dev Immutable, so it holds behind the proxy, whose storage this version never reads.
    function _authorizeUpgrade(address) internal view override {
        if (msg.sender != UPGRADER) revert NotTheUpgrader(msg.sender);
    }
}
