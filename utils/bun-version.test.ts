import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  canonicalBunVersionFromBunVersionFile,
  canonicalBunVersionFromPackageManager,
  collectBunVersionDrift,
  formatBunVersionDrift,
  hardcodedBunVersionsInText,
  isGithubWorkflowYamlPath,
  setupBunPinIssuesInWorkflow,
} from "./bun-version";

const canonical = ["9", "9", "9"].join(".");
const drifted = ["1", "2", "3"].join(".");

describe("Bun version drift", () => {
  it("accepts this repo against .bun-version", () => {
    const repoRoot = join(import.meta.dirname, "..");
    const result = collectBunVersionDrift(repoRoot);
    expect(result.canonical).toBe("1.5.0");
    expect(result.drift).toEqual([]);
  });

  it("reads the canonical version from .bun-version text", () => {
    expect(canonicalBunVersionFromBunVersionFile(`${canonical}\n`)).toBe(canonical);
    expect(() => canonicalBunVersionFromBunVersionFile("not-a-version\n")).toThrow(/\.bun-version/);
  });

  it("names .bun-version when a hard-coded Bun version disagrees", () => {
    const text = [
      `bun-version: ${drifted}`,
      `BUN_VERSION = "${drifted}"`,
      `oven/bun:${drifted}`,
    ].join("\n");
    const drift = hardcodedBunVersionsInText(".github/workflows/example.yml", text, canonical);
    expect(drift.map((hit) => hit.version)).toEqual([drifted, drifted, drifted]);

    const message = formatBunVersionDrift(canonical, drift);
    expect(message).toContain(".bun-version");
    expect(message).toContain("canonical file");
    expect(message).toContain(drifted);
    expect(message).toContain(".github/workflows/example.yml");
  });

  it("ignores a hard-coded version that matches .bun-version", () => {
    const text = [`"@types/bun": "${canonical}"`, `oven/bun:${canonical}`, `bun@${canonical}`].join(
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
    expect(() => canonicalBunVersionFromPackageManager("npm@10.0.0")).toThrow(/packageManager/);
  });

  it("reads the release version when packageManager includes an integrity hash", () => {
    expect(canonicalBunVersionFromPackageManager(`bun@${canonical}+sha512.abc`)).toBe(canonical);
  });

  it("does not report package.json packageManager when another pin disagrees", () => {
    const text = `{"packageManager":"bun@${canonical}","devDependencies":{"@types/bun":"${drifted}"}}`;
    expect(hardcodedBunVersionsInText("package.json", text, canonical)).toEqual([
      { file: "package.json", line: 1, pin: "@types/bun", version: drifted },
    ]);
  });

  it("flags an unquoted BUN_VERSION assignment", () => {
    expect(
      hardcodedBunVersionsInText("Dockerfile", `ARG BUN_VERSION=${drifted}\n`, canonical),
    ).toEqual([{ file: "Dockerfile", line: 1, pin: "BUN_VERSION", version: drifted }]);
  });

  it("flags .cursor/environment.json when its Bun version disagrees", () => {
    const text = `{"install":"curl -fsSL https://bun.sh/install | bash -s \\"bun-v${drifted}\\""}`;
    expect(hardcodedBunVersionsInText(".cursor/environment.json", text, canonical)).toEqual([
      { file: ".cursor/environment.json", line: 1, pin: "bun-v", version: drifted },
    ]);
  });

  it("requires oven-sh/setup-bun steps to use bun-version-file: .bun-version", () => {
    const good = [
      "jobs:",
      "  build:",
      "    steps:",
      "      - uses: oven-sh/setup-bun@v2",
      "        with:",
      "          bun-version-file: .bun-version",
      "",
    ].join("\n");
    expect(setupBunPinIssuesInWorkflow(".github/workflows/ok.yml", good)).toEqual([]);

    const hardcoded = [
      "jobs:",
      "  build:",
      "    steps:",
      "      - uses: oven-sh/setup-bun@v2",
      "        with:",
      '          bun-version: "1.5.0"',
      "",
    ].join("\n");
    expect(setupBunPinIssuesInWorkflow(".github/workflows/bad.yml", hardcoded)).toEqual([
      {
        file: ".github/workflows/bad.yml",
        line: 6,
        pin: "bun-version",
        version: "hardcoded (use bun-version-file: .bun-version)",
      },
      {
        file: ".github/workflows/bad.yml",
        line: 4,
        pin: "bun-version-file",
        version: "missing (expected .bun-version)",
      },
    ]);

    const missing = [
      "jobs:",
      "  build:",
      "    steps:",
      "      - uses: oven-sh/setup-bun@v2",
      "      - run: bun install",
      "",
    ].join("\n");
    expect(setupBunPinIssuesInWorkflow(".github/workflows/missing.yml", missing)).toEqual([
      {
        file: ".github/workflows/missing.yml",
        line: 4,
        pin: "bun-version-file",
        version: "missing (expected .bun-version)",
      },
    ]);

    const named = [
      "jobs:",
      "  build:",
      "    steps:",
      "      - name: Setup Bun",
      "        uses: oven-sh/setup-bun@v2",
      "        with:",
      "          bun-version-file: .bun-version",
      "",
    ].join("\n");
    expect(setupBunPinIssuesInWorkflow(".github/workflows/named.yml", named)).toEqual([]);

    const namedHardcoded = [
      "jobs:",
      "  build:",
      "    steps:",
      "      - name: Setup Bun",
      "        uses: oven-sh/setup-bun@v2",
      "        with:",
      '          bun-version: "1.5.0"',
      "",
    ].join("\n");
    expect(setupBunPinIssuesInWorkflow(".github/workflows/named-bad.yml", namedHardcoded)).toEqual([
      {
        file: ".github/workflows/named-bad.yml",
        line: 7,
        pin: "bun-version",
        version: "hardcoded (use bun-version-file: .bun-version)",
      },
      {
        file: ".github/workflows/named-bad.yml",
        line: 5,
        pin: "bun-version-file",
        version: "missing (expected .bun-version)",
      },
    ]);

    const namedMissing = [
      "jobs:",
      "  build:",
      "    steps:",
      "      - name: Setup Bun",
      "        uses: oven-sh/setup-bun@v2",
      "      - run: bun install",
      "",
    ].join("\n");
    expect(
      setupBunPinIssuesInWorkflow(".github/workflows/named-missing.yml", namedMissing),
    ).toEqual([
      {
        file: ".github/workflows/named-missing.yml",
        line: 5,
        pin: "bun-version-file",
        version: "missing (expected .bun-version)",
      },
    ]);
  });

  it("treats backslash-separated workflow paths as GitHub workflow files", () => {
    expect(isGithubWorkflowYamlPath(".github\\workflows\\cdk-deploy.yml")).toBe(true);
    expect(isGithubWorkflowYamlPath(".github/workflows/cdk-deploy.yml")).toBe(true);
    expect(isGithubWorkflowYamlPath("utils\\bun-version.ts")).toBe(false);
  });
});
