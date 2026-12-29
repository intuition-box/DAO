import type { Config } from "@react-router/dev/config";

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// The pre-rendered docs bake in the WalletConnect project id, so a build
// without it would silently drop WalletConnect from `/docs`.
if (!process.env.WALLETCONNECT_PROJECT_ID) {
  console.warn(
    "WALLETCONNECT_PROJECT_ID is not set: /docs visitors will not be offered WalletConnect",
  );
}

/**
 * The documentation's pages as their `/docs` URLs: every MDX file under
 * `content/docs`, an `index.mdx` standing for its directory. The list is read
 * from the filesystem so a page added or renamed is pre-rendered without
 * touching this config (spec/plan/docs.md, "To do").
 */
function docsUrls(): string[] {
  const root = join(process.cwd(), "content/docs");
  const urls: string[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full, `${prefix}/${entry}`);
      } else if (entry.endsWith(".mdx")) {
        const slug = entry.slice(0, -".mdx".length);
        urls.push(slug === "index" ? prefix : `${prefix}/${slug}`);
      }
    }
  };
  walk(root, "/docs");
  return urls;
}

export default {
  appDirectory: "src",
  ssr: true,
  // The docs (ADR 0099) are pre-rendered to static HTML at build time, so
  // production serves them as static files; react-router-serve already serves
  // build/client statically, ahead of the request handler. The app's own pages
  // stay server-rendered. `timeout` and `retryCount` are not in React Router's
  // prerender type yet, but the build honours them: a CI or Docker host can be
  // slower than the 10s-per-request default assumes, so each request gets more
  // room and transient failures are retried.
  prerender: {
    paths: () => docsUrls(),
    concurrency: 4,
    timeout: 60_000,
    retryCount: 2,
  } as Config["prerender"],
  future: {
    // Vite scans every route module when the dev server starts and bundles
    // all their packages then, instead of finding one on a page's first visit
    // and reloading the page under it
    unstable_optimizeDeps: true,
  },
} satisfies Config;
