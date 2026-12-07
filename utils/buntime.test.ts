import { describe, expect, it } from "vite-plus/test";
import packageJson from "../package.json";
import { canonicalBunVersionFromPackageManager } from "./bun-version";
import {
  BUN_DOCKER_IMAGE,
  BUN_LINUX_X64_RELEASE_URL,
  BUN_TIME_LAYER_SSM_NAME,
  BUN_VERSION,
} from "./buntime";

describe("Bun runtime", () => {
  it("reads the runtime version from package.json packageManager", () => {
    expect(BUN_VERSION).toBe(canonicalBunVersionFromPackageManager(packageJson.packageManager));
    expect(packageJson.devDependencies["bun-types"]).toBe(BUN_VERSION);
  });

  it("points the layer download, Docker image, and SSM name at the runtime version", () => {
    expect(BUN_DOCKER_IMAGE).toBe(`oven/bun:${BUN_VERSION}`);
    expect(BUN_LINUX_X64_RELEASE_URL).toBe(
      `https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/bun-linux-x64.zip`,
    );
    expect(BUN_TIME_LAYER_SSM_NAME).toBe("/markgraefler-volleys/lambda/buntime-arn");
  });
});
