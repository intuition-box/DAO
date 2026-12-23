// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";

/// @notice A later version of the enforcer for the upgrade tests (spec ADR 0110): the same storage
///         and rules, a setup guarded as a real version's must be, and one new view to tell it
///         apart. A real version appends its new state to `QuestVoteEnforcerStorage` (spec ADR
///         0114).
contract QuestVoteEnforcerV2Mock is QuestVoteEnforcer {
    /// @notice The setup a version runs once, inside the scheduled `upgradeToAndCall`, where a real
    ///         version sets its new state. `reinitializer` alone would let anyone run it once an
    ///         upgrade lands without it, so it also refuses any caller but the Timelock (spec ADR
    ///         0110). Version 3: the domain tree's `initializeDomainTree` is version 2 (spec ADR 0150).
    function initializeV2() external reinitializer(3) {
        // The Timelock is the caller of `upgradeToAndCall`, which delegatecalls this setup.
        if (msg.sender != this.timelock()) revert NotTheTimelock(msg.sender);
    }

    /// @notice Which version runs behind the proxy.
    /// @return version_ Always 2.
    function version() external pure returns (uint256 version_) {
        version_ = 2;
    }
}
