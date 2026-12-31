// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import {QuestVoteEnforcer} from "../../src/QuestVoteEnforcer.sol";

/// @notice Deploys `QuestVoteEnforcer` the way production does (ADR 0110): an ERC-1967 proxy to an
///         implementation, initialized inside the proxy's own deployment. Every suite drives the
///         proxy, never the bare implementation.
library EnforcerProxy {
    /// @notice The `initialize` call the proxy's deployment makes.
    /// @param config The settings.
    /// @param owner The account that keeps the admin list.
    /// @param timelock The only account that may upgrade.
    /// @param pauser The account that may pause and unpause.
    /// @param admins The quest admins listed from the start.
    /// @return The calldata of `initialize`.
    function initData(
        QuestVoteEnforcer.Config memory config,
        address owner,
        address timelock,
        address pauser,
        address[] memory admins
    ) internal pure returns (bytes memory) {
        return abi.encodeCall(QuestVoteEnforcer.initialize, (config, owner, timelock, pauser, admins));
    }

    /// @notice A proxy to `implementation`, initialized with `config` and the roles given.
    /// @param implementation The deployed implementation.
    /// @param config The settings.
    /// @param owner The account that keeps the admin list.
    /// @param timelock The only account that may upgrade.
    /// @param pauser The account that may pause and unpause.
    /// @param admins The quest admins listed from the start.
    /// @return The proxy, typed as the enforcer.
    function deploy(
        QuestVoteEnforcer implementation,
        QuestVoteEnforcer.Config memory config,
        address owner,
        address timelock,
        address pauser,
        address[] memory admins
    ) internal returns (QuestVoteEnforcer) {
        bytes memory data = initData(config, owner, timelock, pauser, admins);
        return QuestVoteEnforcer(address(new ERC1967Proxy(address(implementation), data)));
    }
}
