// SPDX-License-Identifier: MIT
pragma solidity >=0.8.23 <0.9.0;

import {Test} from "forge-std/Test.sol";
import {IDelegationManager} from "@delegation-framework/interfaces/IDelegationManager.sol";

import {DeployQuestVoteEnforcer} from "../script/DeployQuestVoteEnforcer.s.sol";
import {QuestVoteEnforcer} from "../src/QuestVoteEnforcer.sol";
import {IMultiVault} from "../src/interfaces/IMultiVault.sol";

/// @notice The settings the deploy script pins on 1155 (spec ADR 0140). `deploy` compares them
///         before it reads the chain, so these tests need no fork; the fork of 1155
///         (test/fork/MainnetLaunch.fork.t.sol) deploys with them.
contract DeployQuestVoteEnforcerTest is Test {
    /// Each value read on 1155 at block 12848864 (2026-12-22), or computed there by the vault's
    /// `calculateAtomId` and `calculateTripleId` from the data the graph script pins.
    address internal constant MULTIVAULT = 0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e;
    address internal constant MANAGER = 0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3;
    address internal constant SAFE = 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658;
    bytes32 internal constant DAO = 0x4fc0ee92eced8378da061ab16b75a89e2de5d801b1978ca809eaedb700d0c6e4;
    bytes32 internal constant COLLECTION = 0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c;
    bytes32 internal constant BEST_OF = 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313;
    bytes32 internal constant SUBDOMAIN_OF = 0x8231a9d7296bb8d87902636a5e32730edabcb8c0855bed88577b1a8f18702eea;
    /// `is domain of`, the tree's top predicate, read on 1155 on 2026-12-23 (spec ADRs 0150, 0166).
    bytes32 internal constant IS_DOMAIN_OF = 0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83;
    bytes32 internal constant STARTS_ON = 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c;
    bytes32 internal constant ENDS_ON = 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6;
    /// The quests level on 13579 (spec ADR 0008): the wrong collection of finding L-2.
    bytes32 internal constant TESTNET_COLLECTION = 0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659;
    /// An app admin on 1155, who holds the two quests' schedules (spec ADR 0139).
    address internal constant APP_ADMIN = 0x868fE5943fc9F1f515b72601951eFA20B693Daf0;

    DeployQuestVoteEnforcer internal script;
    address internal deployer = makeAddr("deployer");

    function setUp() public {
        script = new DeployQuestVoteEnforcer();
        vm.chainId(1155);
    }

    function _safeAlone() internal pure returns (address[] memory list) {
        list = new address[](1);
        list[0] = SAFE;
    }

    function _expectRefused(
        string memory name,
        QuestVoteEnforcer.Config memory c,
        address safe,
        address[] memory admins
    ) internal {
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NotTheMainnetValue.selector, name));
        script.deploy(deployer, 1155, c, safe, admins);
    }

    function test_MainnetSettings_AreTheValuesReadOn1155() public view {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        assertEq(address(c.multiVault), MULTIVAULT);
        assertEq(address(c.delegationManager), MANAGER);
        assertEq(c.daoId, DAO);
        assertEq(c.collectionId, COLLECTION);
        assertEq(c.bestOfId, BEST_OF);
        assertEq(c.subdomainOfId, SUBDOMAIN_OF);
        assertEq(c.isDomainOfId, IS_DOMAIN_OF);
        assertEq(c.startsOnId, STARTS_ON);
        assertEq(c.endsOnId, ENDS_ON);
        assertEq(c.delegateOpens, 3 days);
        assertEq(c.delegateCloses, 1 days);
        assertEq(script.MAINNET_SAFE(), SAFE);
        address[] memory signers = script.mainnetSafeSigners();
        assertEq(signers.length, 3);
        assertEq(signers[0], 0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551);
        assertEq(signers[1], 0xF3c0ce43A91648bcb17465a325031Ddf90294109);
        assertEq(signers[2], 0x25d5C9DbC1E12163B973261A08739927E4F72BA8);
    }

    /// The pinned settings pass, and the chain's checks come next: with no fork, the vault has no code.
    function test_Deploy_OnMainnetReadsTheChainOnceEverySettingIsPinned() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NoCodeAt.selector, MULTIVAULT));
        script.deploy(deployer, 1155, c, SAFE, a);
    }

    function test_RevertWhen_TheMultiVaultIsNotTheMainnetOne() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.multiVault = IMultiVault(0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91);
        _expectRefused("MULTIVAULT_ADDRESS", c, SAFE, _safeAlone());
    }

    function test_RevertWhen_TheDelegationManagerIsNotTheCanonicalOne() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.delegationManager = IDelegationManager(makeAddr("anotherManager"));
        _expectRefused("DELEGATION_MANAGER", c, SAFE, _safeAlone());
    }

    function test_RevertWhen_TheDaoIsNotTheMainnetTriple() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.daoId = COLLECTION;
        _expectRefused("DAO_TERM_ID", c, SAFE, _safeAlone());
    }

    /// Finding L-2 (contracts/audits/2026-12-22.md): a wrong collection would deploy a working
    /// enforcer for other quests. Every other setting is the pinned one, so only the collection
    /// can be the cause.
    function test_RevertWhen_TheCollectionIsNotTheMainnetOne() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.collectionId = TESTNET_COLLECTION;
        _expectRefused("COLLECTION_TERM_ID", c, SAFE, _safeAlone());
    }

    function test_RevertWhen_BestOfIsNotTheMainnetAtom() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.bestOfId = keccak256("another best of");
        _expectRefused("BEST_OF_TERM_ID", c, SAFE, _safeAlone());
    }

    function test_RevertWhen_SubdomainOfIsNotTheMainnetAtom() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.subdomainOfId = keccak256("another is subdomain of");
        _expectRefused("SUBDOMAIN_OF_TERM_ID", c, SAFE, _safeAlone());
    }

    /// The two predicates of the tree swapped: each is an atom on 1155, so only the pin tells them
    /// apart (spec ADR 0166).
    function test_RevertWhen_IsDomainOfIsNotTheMainnetAtom() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.isDomainOfId = c.subdomainOfId;
        _expectRefused("IS_DOMAIN_OF_TERM_ID", c, SAFE, _safeAlone());
    }

    /// The two dates swapped: each id is an atom on 1155, so only the pin tells them apart.
    function test_RevertWhen_TheDatesAreSwapped() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        (c.startsOnId, c.endsOnId) = (c.endsOnId, c.startsOnId);
        _expectRefused("STARTS_ON_TERM_ID", c, SAFE, _safeAlone());
    }

    function test_RevertWhen_EndsOnIsNotTheMainnetAtom() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.endsOnId = STARTS_ON;
        _expectRefused("ENDS_ON_TERM_ID", c, SAFE, _safeAlone());
    }

    function test_RevertWhen_TheWindowOpensAtAnotherOffset() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.delegateOpens = 2 days;
        _expectRefused("DELEGATE_OPENS", c, SAFE, _safeAlone());
    }

    function test_RevertWhen_TheWindowClosesAtAnotherOffset() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.delegateCloses = 0;
        _expectRefused("DELEGATE_CLOSES", c, SAFE, _safeAlone());
    }

    /// A signer's own wallet in place of the Safe would hold the admin list, the pause and the
    /// upgrades alone.
    function test_RevertWhen_TheSafeIsNotTheDaos() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        _expectRefused("SAFE_ADDRESS", c, 0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551, _safeAlone());
    }

    /// The Safe is the only admin on 1155 (spec ADR 0139): an app admin in its place is refused.
    function test_RevertWhen_AnAppAdminIsListed() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = new address[](1);
        a[0] = APP_ADMIN;
        _expectRefused("QUEST_ADMIN_ADDRESSES", c, SAFE, a);
    }

    /// Nor beside the Safe: its schedules would open delegation windows with a personal key.
    function test_RevertWhen_AnAppAdminIsListedBesideTheSafe() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        address[] memory a = new address[](2);
        a[0] = SAFE;
        a[1] = APP_ADMIN;
        _expectRefused("QUEST_ADMIN_ADDRESSES", c, SAFE, a);
    }

    /// With no admin, no quest would ever open its delegated votes.
    function test_RevertWhen_NoAdminIsListed() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        _expectRefused("QUEST_ADMIN_ADDRESSES", c, SAFE, new address[](0));
    }

    /// The pins hold on 1155 only: on 13579 the same call reaches the chain checks with the
    /// testnet collection.
    function test_Deploy_PinsNothingOnAnotherChain() public {
        vm.chainId(13579);
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.collectionId = TESTNET_COLLECTION;
        address[] memory a = _safeAlone();
        vm.expectRevert(abi.encodeWithSelector(DeployQuestVoteEnforcer.NoCodeAt.selector, MULTIVAULT));
        script.deploy(deployer, 13579, c, SAFE, a);
    }

    ////////////////////////////// Two settings with one term id (spec ADR 0199) //////////////////////////////

    /// The seven term ids of `c`, in the order the script compares them, with the variable that
    /// gives each on another chain than 1155.
    function _termIds(QuestVoteEnforcer.Config memory c)
        internal
        pure
        returns (string[7] memory names, bytes32[7] memory ids)
    {
        names = [
            string("DAO_TERM_ID"),
            "COLLECTION_TERM_ID",
            "BEST_OF_TERM_ID",
            "SUBDOMAIN_OF_TERM_ID",
            "IS_DOMAIN_OF_TERM_ID",
            "STARTS_ON_TERM_ID",
            "ENDS_ON_TERM_ID"
        ];
        ids = [c.daoId, c.collectionId, c.bestOfId, c.subdomainOfId, c.isDomainOfId, c.startsOnId, c.endsOnId];
    }

    /// `c` with `id` as its term id number `index`, in the order of `_termIds`.
    function _withTermId(QuestVoteEnforcer.Config memory c, uint256 index, bytes32 id)
        internal
        pure
        returns (QuestVoteEnforcer.Config memory)
    {
        if (index == 0) c.daoId = id;
        else if (index == 1) c.collectionId = id;
        else if (index == 2) c.bestOfId = id;
        else if (index == 3) c.subdomainOfId = id;
        else if (index == 4) c.isDomainOfId = id;
        else if (index == 5) c.startsOnId = id;
        else c.endsOnId = id;
        return c;
    }

    /// Finding P-1: with one atom for `best of` and `is subdomain of`, an entry's claim and a quest's
    /// link are one triple, so a vote for an admin would file the entry under the session. Both are
    /// created atoms, which the chain's checks and `initialize` accept; the script refuses the pair
    /// by the variables that gave it.
    function test_RevertWhen_BestOfAndSubdomainOfAreOneTerm() public {
        vm.chainId(13579);
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.subdomainOfId = c.bestOfId;
        address[] memory a = _safeAlone();
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployQuestVoteEnforcer.SameTermId.selector, "BEST_OF_TERM_ID", "SUBDOMAIN_OF_TERM_ID", BEST_OF
            )
        );
        script.deploy(deployer, 13579, c, SAFE, a);
    }

    /// Any two of the seven, named in the order of `Config`, before any read of the chain: with no
    /// fork, the next refusal would be the vault's missing code.
    function testFuzz_RevertWhen_TwoTermIdsAreTheSame(uint256 one, uint256 other) public {
        one = bound(one, 0, 6);
        other = bound(other, 0, 6);
        vm.assume(one != other);
        (uint256 first, uint256 second) = one < other ? (one, other) : (other, one);
        vm.chainId(13579);
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        (string[7] memory names, bytes32[7] memory ids) = _termIds(c);
        c = _withTermId(c, second, ids[first]);
        address[] memory a = _safeAlone();
        vm.expectRevert(
            abi.encodeWithSelector(DeployQuestVoteEnforcer.SameTermId.selector, names[first], names[second], ids[first])
        );
        script.deploy(deployer, 13579, c, SAFE, a);
    }

    /// On 1155 a pin names the setting first: the seven pins differ, so two equal ids are never
    /// both the pinned ones.
    function test_RevertWhen_TwoTermIdsAreTheSameOnMainnet_NamesThePin() public {
        QuestVoteEnforcer.Config memory c = script.mainnetConfig();
        c.subdomainOfId = c.bestOfId;
        _expectRefused("SUBDOMAIN_OF_TERM_ID", c, SAFE, _safeAlone());
    }
}
