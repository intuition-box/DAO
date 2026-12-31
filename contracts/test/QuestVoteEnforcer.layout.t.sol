// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";
import {ModeCode} from "@delegation-framework/utils/Types.sol";

import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";
import {MockMultiVault} from "./mocks/MockMultiVault.sol";
import {EnforcerProxy} from "./utils/EnforcerProxy.sol";

/// @notice Pins the enforcer's storage (spec ADRs 0114, 0118): the ERC-7201 slot of its namespace,
///         each member of `QuestVoteEnforcerStorage` at its offset, read with `vm.load` on the
///         proxy, and the OpenZeppelin parents in their own namespaces. A version that moves,
///         retypes or removes a member fails here and in `storage-layout/check.sh`, which also
///         catches a variable declared outside the namespaces. A version only adds assertions:
///         the existing ones never change.
contract QuestVoteEnforcerLayoutTest is Test {
    /// `cast index-erc7201 intuition-box.storage.QuestVoteEnforcer`.
    bytes32 internal constant NAMESPACE = 0x50f8e1063597247dabef0b58ece0d81fcb066aeac7bef7646176dc0d59b2ba00;
    /// OpenZeppelin Contracts Upgradeable 5.0.2's namespaces, as their sources declare them.
    bytes32 internal constant OWNABLE = 0x9016d09d72d40fdae2fd8ceac6b6234c7706214fd39c1cd1e609a0528c199300;
    bytes32 internal constant OWNABLE_2_STEP = 0x237e158222e3e6968b72b9db0d8043aacf074ad9f650f0d1606b4d82ee432c00;
    bytes32 internal constant PAUSABLE = 0xcd5ed15c6e187e77e9aee88184c21f4f2182ab5827cb3b7e07fbedcd63f03300;
    bytes32 internal constant INITIALIZABLE = 0xf0c57e16840df040f15088dc2f81fe391c3923bec73e23a9662efc9c229c6a00;
    /// The number of slots `QuestVoteEnforcerStorage` takes from `NAMESPACE`.
    uint256 internal constant MEMBER_SLOTS = 15;

    uint64 internal constant OPENS = 3 days;
    uint64 internal constant CLOSES = 1 days;

    MockMultiVault internal vault;
    QuestVoteEnforcer internal implementation;
    QuestVoteEnforcer internal enforcer;
    address internal enforcerOwner = makeAddr("enforcerOwner");
    address internal timelock = makeAddr("timelock");
    address internal pauser = makeAddr("pauser");
    address internal admin = makeAddr("questAdmin");
    address internal delegationManager = makeAddr("delegationManager");
    bytes32 internal dao = keccak256("(DAO, of, intuition.box)");
    bytes32 internal collection = keccak256("Intuition.box Quest");

    function setUp() public {
        vault = new MockMultiVault();
        vault.setTermCreated(dao, true);
        vault.setTermCreated(collection, true);
        vault.setTermCreated(keccak256("is domain of"), true);
        vault.setTermCreated(keccak256("best of"), true);
        vault.setTermCreated(keccak256("is subdomain of"), true);
        vault.setTermCreated(keccak256("starts_on"), true);
        vault.setTermCreated(keccak256("ends_on"), true);
        address[] memory admins = new address[](1);
        admins[0] = admin;
        vm.etch(delegationManager, hex"00");
        implementation = new QuestVoteEnforcer();
        enforcer = EnforcerProxy.deploy(
            implementation,
            QuestVoteEnforcer.Config({
                multiVault: IMultiVault(address(vault)),
                delegationManager: IDelegationManager(delegationManager),
                daoId: dao,
                collectionId: collection,
                bestOfId: keccak256("best of"),
                subdomainOfId: keccak256("is subdomain of"),
                isDomainOfId: keccak256("is domain of"),
                startsOnId: keccak256("starts_on"),
                endsOnId: keccak256("ends_on"),
                delegateOpens: OPENS,
                delegateCloses: CLOSES
            }),
            enforcerOwner,
            timelock,
            pauser,
            admins
        );
    }

    function _at(uint256 offset) internal view returns (bytes32) {
        return vm.load(address(enforcer), bytes32(uint256(NAMESPACE) + offset));
    }

    function _word(address account) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(account)));
    }

    /// The slot is the ERC-7201 formula applied to the namespace id.
    function test_Layout_NamespaceIsTheErc7201SlotOfItsId() public pure {
        bytes32 derived = keccak256(abi.encode(uint256(keccak256("intuition-box.storage.QuestVoteEnforcer")) - 1))
            & ~bytes32(uint256(0xff));
        assertEq(derived, NAMESPACE);
    }

    function test_Layout_EachSettingSitsAtItsOffset() public view {
        assertEq(_at(0), _word(address(vault)), "multiVault");
        assertEq(_at(1), dao, "daoId");
        assertEq(_at(2), collection, "collectionId");
        assertEq(_at(3), keccak256("best of"), "bestOfId");
        assertEq(_at(4), keccak256("starts_on"), "startsOnId");
        assertEq(_at(5), keccak256("ends_on"), "endsOnId");
        // delegateOpens in bytes 0-7 of the slot, delegateCloses in bytes 8-15.
        assertEq(_at(6), bytes32((uint256(CLOSES) << 64) | uint256(OPENS)), "offsets");
        assertEq(_at(7), _word(timelock), "timelock");
        assertEq(_at(8), _word(pauser), "pauser");
    }

    /// `admins` is the mapping at offset 9: the listed admin's flag is where Solidity puts it.
    function test_Layout_AdminsIsTheMappingAtOffset9() public {
        bytes32 base = bytes32(uint256(NAMESPACE) + 9);
        assertEq(vm.load(address(enforcer), keccak256(abi.encode(admin, base))), bytes32(uint256(1)));
        assertEq(vm.load(address(enforcer), keccak256(abi.encode(makeAddr("notAnAdmin"), base))), bytes32(0));
    }

    /// `used` is the nested mapping at offset 10: a flag written at its slot reads back as used.
    function test_Layout_UsedIsTheNestedMappingAtOffset10() public {
        address manager = makeAddr("delegationManager");
        bytes32 hash = keccak256("delegation hash");
        bytes32 quest = keccak256("quest");
        bytes32 byManager = keccak256(abi.encode(manager, bytes32(uint256(NAMESPACE) + 10)));
        bytes32 byHash = keccak256(abi.encode(hash, byManager));
        bytes32 slot = keccak256(abi.encode(quest, byHash));
        assertFalse(enforcer.isUsed(manager, hash, quest));
        vm.store(address(enforcer), slot, bytes32(uint256(1)));
        assertTrue(enforcer.isUsed(manager, hash, quest));
        assertFalse(enforcer.isUsed(manager, hash, keccak256("another quest")));
    }

    /// The DelegationManager setting (spec ADR 0122) is appended after `used`, at offset 11.
    function test_Layout_DelegationManagerIsAppendedAtOffset11() public view {
        assertEq(_at(11), _word(delegationManager), "delegationManager");
    }

    /// The `is subdomain of` setting (spec ADR 0134) is appended after `delegationManager`, at offset 12.
    function test_Layout_SubdomainOfIsAppendedAtOffset12() public view {
        assertEq(_at(12), keccak256("is subdomain of"), "subdomainOfId");
    }

    /// The `is domain of` setting (spec ADR 0150) is appended after `subdomainOfId`, at offset 13, and
    /// `initialize` sets it with the other settings (spec ADR 0166).
    function test_Layout_IsDomainOfIsAppendedAtOffset13() public view {
        assertEq(_at(13), keccak256("is domain of"), "isDomainOfId");
    }

    /// `checkedLink` (spec ADR 0167) is the nested mapping at offset 14, keyed by the
    /// DelegationManager then the delegator: the record written at its slot is the one `afterHook`
    /// clears, and nothing else.
    function test_Layout_CheckedLinkIsTheNestedMappingAtOffset14() public {
        address delegator = makeAddr("delegationAccount");
        bytes32 byManager = keccak256(abi.encode(delegationManager, bytes32(uint256(NAMESPACE) + 14)));
        bytes32 slot = keccak256(abi.encode(delegator, byManager));
        vm.store(address(enforcer), slot, bytes32(uint256(1)));
        bytes32 other = keccak256(abi.encode(makeAddr("otherDelegator"), byManager));
        vm.store(address(enforcer), other, bytes32(uint256(1)));
        vm.prank(delegationManager);
        enforcer.afterHook("", "", ModeCode.wrap(bytes32(0)), "", bytes32(0), delegator, address(0));
        assertEq(vm.load(address(enforcer), slot), bytes32(0), "the record is not cleared");
        assertEq(vm.load(address(enforcer), other), bytes32(uint256(1)), "another record is cleared");
        assertEq(_at(14), bytes32(0), "the mapping's own slot holds a value");
    }

    /// The OpenZeppelin parents keep their state in their own namespaces.
    function test_Layout_OpenZeppelinParentsUseTheirOwnNamespaces() public {
        assertEq(vm.load(address(enforcer), OWNABLE), _word(enforcerOwner), "owner");
        // `_initialized` is 1 after `initialize`, `_initializing` false.
        assertEq(vm.load(address(enforcer), INITIALIZABLE), bytes32(uint256(1)), "initialized");
        address next = makeAddr("nextOwner");
        vm.prank(enforcerOwner);
        enforcer.transferOwnership(next);
        assertEq(vm.load(address(enforcer), OWNABLE_2_STEP), _word(next), "pendingOwner");
        vm.prank(pauser);
        enforcer.pause();
        assertEq(vm.load(address(enforcer), PAUSABLE), bytes32(uint256(1)), "paused");
    }

    /// No other namespace, nor an ERC-1967 slot, falls inside the enforcer's `MEMBER_SLOTS` slots.
    function test_Layout_NoOtherSlotFallsInsideTheNamespace() public pure {
        bytes32[7] memory others = [
            OWNABLE,
            OWNABLE_2_STEP,
            PAUSABLE,
            INITIALIZABLE,
            ERC1967Utils.IMPLEMENTATION_SLOT,
            ERC1967Utils.ADMIN_SLOT,
            ERC1967Utils.BEACON_SLOT
        ];
        for (uint256 i; i < others.length; ++i) {
            uint256 slot = uint256(others[i]);
            assertTrue(slot < uint256(NAMESPACE) || slot >= uint256(NAMESPACE) + MEMBER_SLOTS, "overlap");
        }
    }

    /// The implementation's own storage stays empty: its initializers are disabled, nothing else.
    function test_Layout_TheImplementationHoldsNoState() public view {
        for (uint256 i; i < MEMBER_SLOTS; ++i) {
            assertEq(vm.load(address(implementation), bytes32(uint256(NAMESPACE) + i)), bytes32(0));
        }
        assertEq(vm.load(address(implementation), OWNABLE), bytes32(0), "owner");
        assertEq(vm.load(address(implementation), INITIALIZABLE), bytes32(uint256(type(uint64).max)), "initializers");
    }
}
