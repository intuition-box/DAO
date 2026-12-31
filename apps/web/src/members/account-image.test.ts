import { describe, expect, it } from "vitest";

import { ipfsToGatewayUrl } from "@/quests/use-quests";

import { accountImageOf } from "./account-image";

const ENS = "https://metadata.ens.domains/mainnet/avatar/zed.trust";
const CID = "bafkreickjo5zyuwo2dpw577m3zxltrathhhovuiiglzunceul2uhzwc6yy";
const TNS = `https://chocolate-sympathetic-beaver-889.mypinata.cloud/ipfs/${CID}`;
const GATEWAY = ipfsToGatewayUrl(`ipfs://${CID}`);

describe("accountImageOf", () => {
  it("keeps ENS's picture as it is", () => {
    expect(accountImageOf({ image: ENS, cached_image: null })).toBe(ENS);
  });

  it("loads a TNS or IPFS picture by its CID through the app's gateway", () => {
    expect(accountImageOf({ image: TNS, cached_image: null })).toBe(GATEWAY);
    expect(accountImageOf({ image: `ipfs://${CID}` })).toBe(GATEWAY);
  });

  it("leaves out a picture the indexer flagged unsafe", () => {
    expect(
      accountImageOf({ image: ENS, cached_image: { safe: false } }),
    ).toBeNull();
    expect(
      accountImageOf({ image: TNS, cached_image: { safe: false } }),
    ).toBeNull();
  });

  it("accepts safe or unchecked pictures from the known places", () => {
    expect(accountImageOf({ image: ENS, cached_image: { safe: true } })).toBe(
      ENS,
    );
    expect(accountImageOf({ image: TNS, cached_image: { safe: null } })).toBe(
      GATEWAY,
    );
  });

  it("keeps the gradient for any other address", () => {
    for (const picture of [
      "https://cdn.example/zed.png",
      "http://metadata.ens.domains/mainnet/avatar/zed.trust",
      "https://user:pass@metadata.ens.domains/mainnet/avatar/zed.trust",
      "javascript:alert(1)",
      "ipfs://not-a-cid",
      `https://evil.example/ipfs/${CID}`,
      `https://chocolate-sympathetic-beaver-889.mypinata.cloud/ipfs/${CID}/more`,
    ])
      expect(accountImageOf({ image: picture })).toBeNull();
  });
});
