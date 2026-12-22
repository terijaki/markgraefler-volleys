import { readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";

/** package.json is the canonical Bun version file. Tooling reads `packageManager`. */
export const CANONICAL_BUN_VERSION_FILE = "package.json";

const PACKAGE_MANAGER_BUN = /^bun@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+[0-9A-Za-z.-]+)?$/;
const VERSION = String.raw`(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)`;

const PIN_PATTERNS: ReadonlyArray<{ pin: string; source: string }> = [
  { pin: "bun@", source: String.raw`(?<![\w.-])bun@${VERSION}` },
  { pin: "oven/bun", source: String.raw`oven/bun:${VERSION}` },
  { pin: "bun-v", source: String.raw`bun-v${VERSION}` },
  { pin: "bun-types", source: String.raw`["']bun-types["']\s*:\s*["']${VERSION}["']` },
  { pin: "bun-types", source: String.raw`bun-types@${VERSION}` },
  { pin: "@types/bun", source: String.raw`["']@types/bun["']\s*:\s*["']${VERSION}["']` },
  { pin: "@types/bun", source: String.raw`@types/bun@${VERSION}` },
  { pin: "BUN_VERSION", source: String.raw`BUN_VERSION\s*[:=]\s*["']?${VERSION}` },
  { pin: "BUN_VERSION", source: String.raw`BUN_VERSION[^\n]{0,80}?["']${VERSION}["']` },
  { pin: "bun-version", source: String.raw`bun-version\s*:\s*["']?${VERSION}` },
  { pin: "bun", source: String.raw`["']bun["']\s*:\s*["']${VERSION}["']` },
];

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".json",
  ".yml",
  ".yaml",
  ".md",
  ".toml",
  ".sh",
  ".txt",
]);

const EXTRA_BASENAMES = new Set(["Dockerfile", "bun.lock", ".bun-version", ".tool-versions"]);

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "cdk.out",
  ".output",
  "dist",
  "coverage",
  ".turbo",
  ".vite",
  ".cache",
]);

export type BunVersionDrift = {
  file: string;
  line: number;
  pin: string;
  version: string;
};

export function canonicalBunVersionFromPackageManager(packageManager: string): string {
  const version = PACKAGE_MANAGER_BUN.exec(packageManager)?.[1];
  if (!version) {
    throw new Error(
      `${CANONICAL_BUN_VERSION_FILE} is the canonical Bun version file and must set packageManager to "bun@<version>".`,
    );
  }
  return version;
}

export function canonicalBunVersionFromPackageJsonText(text: string): string {
  const packageManager = /"packageManager"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  if (!packageManager) {
    throw new Error(
      `${CANONICAL_BUN_VERSION_FILE} is the canonical Bun version file and must set packageManager to "bun@<version>".`,
    );
  }
  return canonicalBunVersionFromPackageManager(packageManager);
}

export function hardcodedBunVersionsInText(
  file: string,
  text: string,
  canonical: string,
): BunVersionDrift[] {
  const base = basename(file);
  if (base === ".bun-version") {
    const version = text.trim();
    if (version !== canonical) {
      return [{ file, line: 1, pin: ".bun-version", version }];
    }
    return [];
  }

  const hits: BunVersionDrift[] = [];
  const seen = new Set<string>();

  if (base === ".tool-versions") {
    const toolPattern = new RegExp(String.raw`^bun\s+${VERSION}\s*$`, "gm");
    for (const match of text.matchAll(toolPattern)) {
      record(hits, seen, file, text, match.index ?? 0, "tool-versions", match[1], canonical);
    }
  }

  for (const { pin, source } of PIN_PATTERNS) {
    const pattern = new RegExp(source, "g");
    for (const match of text.matchAll(pattern)) {
      const index = match.index ?? 0;
      if (pin === "bun@" && isCanonicalPackageManagerPin(text, index)) continue;
      const version = match[1];
      if (!version) continue;
      record(hits, seen, file, text, index, pin, version, canonical);
    }
  }

  return hits;
}

export function collectBunVersionDrift(repoRoot: string): {
  canonical: string;
  drift: BunVersionDrift[];
} {
  const packageJsonPath = join(repoRoot, CANONICAL_BUN_VERSION_FILE);
  const canonical = canonicalBunVersionFromPackageJsonText(readFileSync(packageJsonPath, "utf8"));
  const files: string[] = [];
  walk(repoRoot, files);

  const drift: BunVersionDrift[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (text.includes("\0")) continue;
    const relativePath = relative(repoRoot, file);
    drift.push(...hardcodedBunVersionsInText(relativePath, text, canonical));
  }

  drift.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { canonical, drift };
}

export function formatBunVersionDrift(canonical: string, drift: BunVersionDrift[]): string {
  const header = `Bun version drift: hard-coded Bun version disagrees with ${CANONICAL_BUN_VERSION_FILE} (canonical file; packageManager is bun@${canonical}).`;
  const details = drift.map((hit) => `  ${hit.file}:${hit.line} ${hit.pin} is ${hit.version}`);
  return [header, ...details].join("\n");
}

function record(
  hits: BunVersionDrift[],
  seen: Set<string>,
  file: string,
  text: string,
  index: number,
  pin: string,
  version: string | undefined,
  canonical: string,
): void {
  if (!version || version === canonical) return;
  const line = lineNumber(text, index);
  const key = `${file}:${line}:${version}`;
  if (seen.has(key)) return;
  seen.add(key);
  hits.push({ file, line, pin, version });
}

function isCanonicalPackageManagerPin(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 40), index);
  return /"packageManager"\s*:\s*"$/.test(before);
}

function lineNumber(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function walk(dir: string, files: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, files);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!shouldScan(entry.name)) continue;
    files.push(fullPath);
  }
}

function shouldScan(name: string): boolean {
  if (EXTRA_BASENAMES.has(name)) return true;
  if (name.endsWith(".Dockerfile")) return true;
  return TEXT_EXTENSIONS.has(extname(name));
}
