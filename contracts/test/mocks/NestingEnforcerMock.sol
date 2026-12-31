// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {CaveatEnforcer} from "@delegation-framework/enforcers/CaveatEnforcer.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {ModeCode} from "@delegation-framework/utils/Types.sol";
import {ModeLib} from "@erc7579/lib/ModeLib.sol";

/// @notice A caveat whose `beforeHook` redeems another chain, once, from inside the redemption that
///         runs it, as a caveat a delegator signs outside the app could (finding H-1): the
///         framework's `redeemDelegations` takes no reentrancy guard. Unarmed, it passes.
contract NestingEnforcerMock is CaveatEnforcer {
    IDelegationManager internal immutable MANAGER;
    bytes internal context;
    bytes internal execution;
    bool internal armed;

    /// @param manager The DelegationManager the nested chain is redeemed on.
    constructor(IDelegationManager manager) {
        MANAGER = manager;
    }

    /// @notice Sets the chain and the execution the next `beforeHook` redeems.
    /// @param _context The nested chain's permission context, leaf to root.
    /// @param _execution The nested chain's single execution.
    function arm(bytes calldata _context, bytes calldata _execution) external {
        context = _context;
        execution = _execution;
        armed = true;
    }

    /// @notice Redeems the armed chain, as this contract, then disarms; passes when unarmed.
    function beforeHook(bytes calldata, bytes calldata, ModeCode, bytes calldata, bytes32, address, address)
        public
        override
    {
        if (!armed) return;
        armed = false;
        bytes[] memory contexts_ = new bytes[](1);
        contexts_[0] = context;
        ModeCode[] memory modes_ = new ModeCode[](1);
        modes_[0] = ModeLib.encodeSimpleSingle();
        bytes[] memory executions_ = new bytes[](1);
        executions_[0] = execution;
        MANAGER.redeemDelegations(contexts_, modes_, executions_);
    }
}
