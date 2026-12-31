import { ipfsToGatewayUrl } from "@/quests/use-quests";

const ENS_AVATAR_HOST = "metadata.ens.domains";
const TNS_GATEWAY_HOST = "chocolate-sympathetic-beaver-889.mypinata.cloud";
const IPFS_CID = /^[A-Za-z0-9]{46,}$/;

/** What the indexer returns for an account's picture: the configured link and whether it is safe to show. */
export interface AccountImageSource {
  image?: string | null;
  cached_image?: { safe?: boolean | null } | null;
}

const isCid = (value: string) => IPFS_CID.test(value);

/**
 * The account picture to show, from places we know: ENS's avatar service as
 * it is, or an IPFS CID loaded through the app's gateway. A picture the
 * indexer flagged unsafe, or one from anywhere else, is left out so the
 * address gradient shows instead.
 */
export function accountImageOf(
  account: AccountImageSource | null | undefined,
): string | null {
  if (!account || account.cached_image?.safe === false) return null;
  const raw = account.image?.trim();
  if (!raw) return null;
  if (raw.startsWith("ipfs://")) {
    const cid = raw.slice("ipfs://".length);
    return isCid(cid) ? (ipfsToGatewayUrl(`ipfs://${cid}`) ?? null) : null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    return null;
  if (url.hostname === ENS_AVATAR_HOST) return raw;
  if (url.hostname === TNS_GATEWAY_HOST) {
    const match = /^\/ipfs\/([^/]+)$/.exec(url.pathname);
    const cid = match?.[1];
    if (cid && isCid(cid)) return ipfsToGatewayUrl(`ipfs://${cid}`) ?? null;
  }
  return null;
}
