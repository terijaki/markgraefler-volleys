import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  canonicalBunVersionFromPackageManager,
  collectBunVersionDrift,
  formatBunVersionDrift,
  hardcodedBunVersionsInText,
} from "./bun-version";

const canonical = ["9", "9", "9"].join(".");
const drifted = ["1", "2", "3"].join(".");

describe("Bun version drift", () => {
  it("accepts this repo against package.json packageManager", () => {
    const repoRoot = join(import.meta.dirname, "..");
    const result = collectBunVersionDrift(repoRoot);
    expect(result.drift).toEqual([]);
  });

  it("names package.json when a hard-coded Bun version disagrees", () => {
    const text = [
      `bun-version: ${drifted}`,
      `BUN_VERSION = "${drifted}"`,
      `oven/bun:${drifted}`,
    ].join("\n");
    const drift = hardcodedBunVersionsInText(".github/workflows/example.yml", text, canonical);
    expect(drift.map((hit) => hit.version)).toEqual([drifted, drifted, drifted]);

    const message = formatBunVersionDrift(canonical, drift);
    expect(message).toContain("package.json");
    expect(message).toContain("canonical file");
    expect(message).toContain(drifted);
    expect(message).toContain(".github/workflows/example.yml");
  });

  it("ignores a hard-coded version that matches package.json", () => {
    const text = [`"bun-types": "${canonical}"`, `oven/bun:${canonical}`, `bun@${canonical}`].join(
      "\n",
    );
    expect(hardcodedBunVersionsInText("package.json", text, canonical)).toEqual([]);
  });

  it("flags .bun-version and .tool-versions when they disagree", () => {
    expect(hardcodedBunVersionsInText(".bun-version", `${drifted}\n`, canonical)).toEqual([
      { file: ".bun-version", line: 1, pin: ".bun-version", version: drifted },
    ]);
    expect(hardcodedBunVersionsInText(".tool-versions", `bun ${drifted}\n`, canonical)).toEqual([
      { file: ".tool-versions", line: 1, pin: "tool-versions", version: drifted },
    ]);
  });

  it("rejects a packageManager field that is not a Bun pin", () => {
    expect(() => canonicalBunVersionFromPackageManager("npm@10.0.0")).toThrow(/package\.json/);
  });

  it("reads the release version when packageManager includes an integrity hash", () => {
    expect(canonicalBunVersionFromPackageManager(`bun@${canonical}+sha512.abc`)).toBe(canonical);
  });

  it("does not report package.json packageManager when another pin disagrees", () => {
    const text = `{"packageManager":"bun@${canonical}","devDependencies":{"bun-types":"${drifted}"}}`;
    expect(hardcodedBunVersionsInText("package.json", text, canonical)).toEqual([
      { file: "package.json", line: 1, pin: "bun-types", version: drifted },
    ]);
  });

  it("flags an unquoted BUN_VERSION assignment", () => {
    expect(
      hardcodedBunVersionsInText("Dockerfile", `ARG BUN_VERSION=${drifted}\n`, canonical),
    ).toEqual([{ file: "Dockerfile", line: 1, pin: "BUN_VERSION", version: drifted }]);
  });
});
