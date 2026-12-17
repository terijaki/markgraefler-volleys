/**
 * Vite plugin that runs `bun ./scripts/build-images.ts` on buildStart and
 * when the dev server starts, so content image variants exist for both
 * `vp dev` and `vp build`. Uses Bun (alongside Node 26 / vp) for Bun.Image.
 */

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import type { Plugin } from "vite";

function runBuildImages(root: string): void {
  const scriptPath = resolve(root, "scripts/build-images.ts");
  const result = spawnSync("bun", [scriptPath], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`content image build failed with exit code ${result.status ?? "unknown"}`);
  }
}

export function contentImagesPlugin(): Plugin {
  let root = process.cwd();
  let ranForDevServer = false;

  return {
    name: "mv-content-images",
    configResolved(config) {
      root = config.root;
    },
    buildStart() {
      runBuildImages(root);
    },
    configureServer() {
      if (ranForDevServer) return;
      ranForDevServer = true;
      runBuildImages(root);
    },
  };
}
