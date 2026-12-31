import { describe, expect, it } from "vitest";

import { ENFORCER_MANIFESTS, loadQuestVoteEnforcer } from "./deployments";

const VAULT = "0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91";

describe("loadQuestVoteEnforcer", () => {
  it("reports not-deployed for a chain with no manifest in packages/core/deployments", () => {
    expect(ENFORCER_MANIFESTS[424242]).toBeUndefined();
    expect(loadQuestVoteEnforcer(424242, VAULT)).toEqual({
      kind: "not-deployed",
      chainId: 424242,
    });
  });

  it("ships no mainnet manifest until the enforcer v3 is deployed there, so delegation stays off on 1155 (ADR 0163)", () => {
    expect(ENFORCER_MANIFESTS[1155]).toBeUndefined();
    expect(
      loadQuestVoteEnforcer(1155, "0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e"),
    ).toEqual({ kind: "not-deployed", chainId: 1155 });
  });

  it("loads the testnet deployment of v3 from packages/core/deployments/13579.json (ADR 0203)", () => {
    const d = loadQuestVoteEnforcer(13579, VAULT);
    expect(d.kind).toBe("deployed");
    if (d.kind !== "deployed") return;
    expect(d.config.enforcer).toBe(
      "0x20810F394228c5108d258B340914Dd6BebD2e0d1",
    );
    // the proxy's deployment block, where the delegation log scans start
    expect(d.deployBlock).toBe(10_620_761n);
  });

  it("names the testnet predicate atoms has voting account and has delegation account (ADR 0204)", () => {
    const d = loadQuestVoteEnforcer(13579, VAULT);
    if (d.kind !== "deployed") throw new Error(`testnet manifest: ${d.kind}`);
    // `has voting account` created on 13579 on 2026-12-08, `has delegation account` on
    // 2026-12-31 with the domain tree, by 0x0478…0F74: the same atoms as on 1155
    expect(d.predicates).toEqual({
      hasVotingAccountId:
        "0x91f97f294ff358ba6a5111ead8b145313e35721b58b1fa71c90a6d738085595e",
      hasDelegationManagerId:
        "0x15809c1e3d8f0b540fa824a8b760c9b1b4b2756bc18aba42be4ebdabf3db43a1",
    });
  });

  it("names the testnet's DAO level, Timelock, pauser and admins, test account 1 in the Safe's place (ADRs 0111, 0203)", () => {
    const d = loadQuestVoteEnforcer(13579, VAULT);
    if (d.kind !== "deployed") throw new Error(`testnet manifest: ${d.kind}`);
    expect(d.config.daoId).toBe(
      "0xd2bcbd8fbf650cbca62087ea324779d309abe47198b8d82be33c7690f4042cc8",
    );
    expect(d.timelock).toBe("0x1acFFBd365e6D0F7b8897112DDC78e7FBC625f1D");
    expect(d.pauser).toBe("0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74");
    expect(d.admins).toEqual([
      "0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74",
      "0x868fE5943fc9F1f515b72601951eFA20B693Daf0",
    ]);
  });

  it("refuses the testnet manifest against another vault", () => {
    expect(
      loadQuestVoteEnforcer(13579, "0xF76d6976DeBFbB012ebc53e925BC4AEFCaA7C6c6")
        .kind,
    ).toBe("invalid");
  });

  it("keys every shipped manifest by the chain id in its file name", () => {
    for (const key of Object.keys(ENFORCER_MANIFESTS))
      expect(Number.isInteger(Number(key))).toBe(true);
  });
});
