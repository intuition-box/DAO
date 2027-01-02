import { ROOT_AUTHORITY, type Delegation } from "@metamask/smart-accounts-kit";
import { getDelegationHashOffchain } from "@metamask/smart-accounts-kit/utils";
import { sliceHex, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";

import {
  encodeTreeTerms,
  type QuestVoteEnforcerConfig,
} from "../delegation/quest-vote-enforcer";
import {
  delegationTypedData,
  type SignedDelegation,
} from "../delegation/signing";
import { deriveVotingAccount } from "../delegation/voting-account";

/**
 * Terms in a layout an enforcer before v3 read and v3 refuses (ADR 0186): the
 * first 96 bytes of today's terms (the wallet, the domain and the cap), 128
 * (those and the manager) or 160 (those and the delegate link). For the tests
 * that show such terms are refused.
 */
export function olderTerms(
  bytes: 96 | 128 | 160,
  fields: {
    wallet: Address;
    domainId: Hex;
    capPerQuest: bigint;
    manager?: Address;
    delegateLink?: Hex;
  },
): Hex {
  return sliceHex(
    encodeTreeTerms({
      manager: zeroAddress,
      delegateLink: zeroHash,
      ...fields,
      maxDepth: 0n,
      snapshotRoot: zeroHash,
    }),
    0,
    bytes,
  );
}

/**
 * The manager link of an earlier setup, as its wallet signed it: `owner`'s
 * voting account to `manager` under `QuestVoteEnforcer` alone, with the
 * 128-byte terms. The app no longer reads it (ADRs 0130, 0168), and the
 * DelegationManager honors it until it is disabled (ADR 0197).
 */
export async function earlierManagerLink(
  config: Pick<
    QuestVoteEnforcerConfig,
    "chainId" | "enforcer" | "collectionId"
  >,
  owner: PrivateKeyAccount,
  manager: Address,
  salt: Hex = "0x0e",
): Promise<SignedDelegation> {
  const unsigned: Delegation = {
    delegate: manager,
    delegator: (await deriveVotingAccount(config.chainId, owner.address))
      .address,
    authority: ROOT_AUTHORITY,
    caveats: [
      {
        enforcer: config.enforcer,
        terms: olderTerms(128, {
          wallet: owner.address,
          domainId: config.collectionId,
          capPerQuest: 10n ** 18n,
          manager,
        }),
        args: "0x",
      },
    ],
    salt,
    signature: "0x",
  };
  return {
    ...unsigned,
    signature: await owner.signTypedData(
      delegationTypedData(unsigned, config.chainId),
    ),
    hash: getDelegationHashOffchain(unsigned),
  };
}
