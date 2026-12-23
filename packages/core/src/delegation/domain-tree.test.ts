// @vitest-environment node
import {
  BaseError,
  ContractFunctionExecutionError,
  ContractFunctionZeroDataError,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it } from "vitest";

import { revertedRead } from "../test/fake-network";
import { readsDomainTree, readVotePath } from "./domain-tree";
import {
  questVoteEnforcerAbi,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";

// Placeholders: never real ids.
const CONFIG: QuestVoteEnforcerConfig = {
  chainId: 13579,
  multivault: "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91",
  enforcer: "0x5555555555555555555555555555555555555555",
  daoId: null,
  collectionId: `0x${"c0".repeat(32)}`,
  bestOfId: `0x${"b0".repeat(32)}`,
  startsOnId: `0x${"51".repeat(32)}`,
  endsOnId: `0x${"e0".repeat(32)}`,
};
const QUEST: Hex = `0x${"0a".repeat(32)}`;
const DAO: Hex = `0x${"da".repeat(32)}`;
const IS_DOMAIN_OF: Hex = `0x${"d0".repeat(32)}`;
const SUBDOMAIN_OF: Hex = `0x${"5d".repeat(32)}`;
const SAFE: Address = "0x1111111111111111111111111111111111111111";
const ADMIN: Address = "0x2222222222222222222222222222222222222222";
const DELISTED: Address = "0x3333333333333333333333333333333333333333";

/** The link `(child, predicate, parent)` as the stand-in vault names it. */
const link = (child: Hex, predicate: Hex, parent: Hex) =>
  `triple:${child}|${predicate}|${parent}`;
const QUEST_LINK = link(QUEST, SUBDOMAIN_OF, CONFIG.collectionId);
const TOP_LINK = link(CONFIG.collectionId, IS_DOMAIN_OF, DAO);

/**
 * The chain at the network boundary: the enforcer on the domain tree (or the
 * one on the quests, which has no `IS_DOMAIN_OF_ID`), listing `SAFE` and
 * `ADMIN`; the vault computes link ids from their parts and reports shares
 * on the default curve.
 */
function chain({
  tree = true,
  held = new Set<string>(),
  domainTreeRead,
}: {
  tree?: boolean;
  held?: Set<string>;
  domainTreeRead?: () => never;
}) {
  const reads: string[] = [];
  const client = {
    readContract: async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address;
      functionName: string;
      args?: unknown[];
    }) => {
      reads.push(functionName);
      const onEnforcer = address === CONFIG.enforcer;
      switch (functionName) {
        case "IS_DOMAIN_OF_ID":
          if (domainTreeRead) domainTreeRead();
          if (!tree) throw revertedRead("IS_DOMAIN_OF_ID");
          return IS_DOMAIN_OF;
        case "DAO_ID":
          return DAO;
        case "SUBDOMAIN_OF_ID":
          return SUBDOMAIN_OF;
        case "isAdmin":
          if (!onEnforcer) throw new Error(`isAdmin read on ${address}`);
          return args[0] === SAFE || args[0] === ADMIN;
        case "getBondingCurveConfig":
          return { registry: zeroAddress, defaultCurveId: 1n };
        case "calculateTripleId":
          return link(...(args as [Hex, Hex, Hex])); // calculateTripleId(subject, predicate, object)
        case "getShares":
          if (args[2] !== 1n) throw new Error(`curve ${String(args[2])}`);
          // getShares(account, term, curve): an address and a term id
          return held.has(`${args[0] as string}@${args[1] as string}`)
            ? 7n
            : 0n;
        default:
          throw new Error(`unexpected read ${functionName}`);
      }
    },
  } as unknown as Pick<PublicClient, "readContract">; // only readContract is reached
  return { client, reads };
}

const read = (
  client: Pick<PublicClient, "readContract">,
  admins: readonly Address[] = [SAFE],
) => readVotePath(client, { config: CONFIG, questId: QUEST, admins });

describe("readVotePath: the path a vote walks up to the DAO, each hop held by a listed admin (ADRs 0150, 0154, 0157)", () => {
  it("gives a quest the path [quests, DAO], with the admin holding each link", async () => {
    const { client } = chain({
      held: new Set([`${SAFE}@${QUEST_LINK}`, `${SAFE}@${TOP_LINK}`]),
    });
    expect(await read(client)).toEqual({
      path: [CONFIG.collectionId, DAO],
      hopAdmins: [SAFE, SAFE],
    });
  });

  it("reads `is domain of` toward the DAO and `is subdomain of` below it, as the enforcer does (ADR 0134)", async () => {
    const { client } = chain({
      held: new Set([`${ADMIN}@${QUEST_LINK}`, `${SAFE}@${TOP_LINK}`]),
    });
    expect(await read(client, [SAFE, ADMIN])).toEqual({
      path: [CONFIG.collectionId, DAO],
      hopAdmins: [ADMIN, SAFE],
    });
  });

  it("still gives the path up to the deployment’s DAO where the enforcer reads none, each hop the first listed admin (ADR 0157)", async () => {
    const { client, reads } = chain({ tree: false });
    const votePath = await readVotePath(client, {
      config: { ...CONFIG, daoId: DAO },
      questId: QUEST,
      admins: [DELISTED, ADMIN, SAFE],
    });
    expect(votePath).toEqual({
      path: [CONFIG.collectionId, DAO],
      hopAdmins: [ADMIN, ADMIN],
    });
    // the enforcer on 13579 has neither, and the one on the quests reads no shares on the links
    expect(reads).not.toContain("DAO_ID");
    expect(reads).not.toContain("SUBDOMAIN_OF_ID");
    expect(reads).not.toContain("getShares");
  });

  it("stops the path at the quests where the deployment names no DAO, as on 13579", async () => {
    const { client } = chain({ tree: false });
    expect(await read(client, [DELISTED])).toEqual({
      path: [CONFIG.collectionId],
      hopAdmins: [DELISTED],
    });
  });

  it("skips an admin the enforcer does not list, even one holding the link", async () => {
    const { client } = chain({
      held: new Set([
        `${DELISTED}@${QUEST_LINK}`,
        `${DELISTED}@${TOP_LINK}`,
        `${ADMIN}@${QUEST_LINK}`,
        `${ADMIN}@${TOP_LINK}`,
      ]),
    });
    expect(await read(client, [DELISTED, ADMIN])).toEqual({
      path: [CONFIG.collectionId, DAO],
      hopAdmins: [ADMIN, ADMIN],
    });
  });

  it("names a listed admin on a link no admin holds, so the enforcer refuses it by name", async () => {
    const { client } = chain({ held: new Set([`${SAFE}@${TOP_LINK}`]) });
    expect(await read(client, [DELISTED, SAFE])).toEqual({
      path: [CONFIG.collectionId, DAO],
      hopAdmins: [SAFE, SAFE],
    });
  });

  it("names the first admin given when the enforcer lists none, and the zero address when none is given", async () => {
    expect(await read(chain({}).client, [DELISTED])).toEqual({
      path: [CONFIG.collectionId, DAO],
      hopAdmins: [DELISTED, DELISTED],
    });
    expect(await read(chain({}).client, [])).toEqual({
      path: [CONFIG.collectionId, DAO],
      hopAdmins: [zeroAddress, zeroAddress],
    });
  });

  it("rethrows a read that fails otherwise than with no data, the network’s or an address with no code: no args are guessed", async () => {
    const failures = [
      new BaseError("HTTP request failed."),
      revertedRead("IS_DOMAIN_OF_ID", "0x12345678"),
      new ContractFunctionExecutionError(
        new ContractFunctionZeroDataError({ functionName: "IS_DOMAIN_OF_ID" }),
        { abi: questVoteEnforcerAbi, functionName: "IS_DOMAIN_OF_ID" },
      ),
    ];
    for (const failure of failures) {
      const { client } = chain({
        domainTreeRead: () => {
          throw failure;
        },
      });
      await expect(read(client)).rejects.toBe(failure);
    }
  });
});

describe("readsDomainTree: whether the chain's enforcer reads the domain tree, so the app signs its terms (ADRs 0157, 0159)", () => {
  it("is true where the enforcer answers IS_DOMAIN_OF_ID, with that read alone", async () => {
    const { client, reads } = chain({});
    expect(await readsDomainTree(client, CONFIG)).toBe(true);
    expect(reads).toEqual(["IS_DOMAIN_OF_ID"]);
  });

  it("is false where it reverts with no data: the enforcer on the quests, which reads the v2 terms only", async () => {
    expect(await readsDomainTree(chain({ tree: false }).client, CONFIG)).toBe(
      false,
    );
  });

  it("rethrows any other failure: terms signed for the wrong enforcer would stop every vote through them", async () => {
    const failures = [
      new BaseError("HTTP request failed."),
      revertedRead("IS_DOMAIN_OF_ID", "0x12345678"),
    ];
    for (const failure of failures) {
      const { client } = chain({
        domainTreeRead: () => {
          throw failure;
        },
      });
      await expect(readsDomainTree(client, CONFIG)).rejects.toBe(failure);
    }
  });
});
