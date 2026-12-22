import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";

/** `.bun-version` is the canonical Bun version file. */
export const CANONICAL_BUN_VERSION_FILE = ".bun-version";

const PACKAGE_MANAGER_BUN = /^bun@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+[0-9A-Za-z.-]+)?$/;
const VERSION = String.raw`(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)`;
const BUN_VERSION_LINE = new RegExp(String.raw`^${VERSION}$`);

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

const SETUP_BUN_USES = /^\s*(?:-\s+)?uses:\s*["']?oven-sh\/setup-bun@\S+/;
const STEP_LIST_ITEM = /^\s*-\s+/;
const BUN_VERSION_FILE_PIN = /bun-version-file\s*:\s*["']?\.bun-version["']?\s*$/;
const HARDCODED_BUN_VERSION_KEY = /^\s*bun-version\s*:/;
const WORKFLOW_YML = /^\.github\/workflows\/[^/]+\.ya?ml$/;

export type BunVersionDrift = {
  file: string;
  line: number;
  pin: string;
  version: string;
};

export function canonicalBunVersionFromBunVersionFile(text: string): string {
  const version = text.trim();
  if (!BUN_VERSION_LINE.test(version)) {
    throw new Error(
      `${CANONICAL_BUN_VERSION_FILE} is the canonical Bun version file and must contain a Bun version.`,
    );
  }
  return version;
}

export function canonicalBunVersionFromPackageManager(packageManager: string): string {
  const version = PACKAGE_MANAGER_BUN.exec(packageManager)?.[1];
  if (!version) {
    throw new Error(`package.json packageManager must be "bun@<version>".`);
  }
  return version;
}

export function canonicalBunVersionFromPackageJsonText(text: string): string {
  const packageManager = /"packageManager"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  if (!packageManager) {
    throw new Error(`package.json must set packageManager to "bun@<version>".`);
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
      if (pin === "bun@" && isPackageManagerPin(text, index)) continue;
      const version = match[1];
      if (!version) continue;
      record(hits, seen, file, text, index, pin, version, canonical);
    }
  }

  return hits;
}

export function isGithubWorkflowYamlPath(relativePath: string): boolean {
  return WORKFLOW_YML.test(toPosixPath(relativePath));
}

export function setupBunPinIssuesInWorkflow(file: string, text: string): BunVersionDrift[] {
  const issues: BunVersionDrift[] = [];
  const lines = text.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !SETUP_BUN_USES.test(line)) continue;

    const stepStart = setupBunStepStartIndex(lines, i);
    const stepLine = lines[stepStart];
    if (!stepLine) continue;
    const stepIndent = stepLine.search(/\S/);
    const body: string[] = [];
    for (let j = stepStart + 1; j < lines.length; j++) {
      const bodyLine = lines[j];
      if (bodyLine === undefined) break;
      if (bodyLine.trim() === "") {
        body.push(bodyLine);
        continue;
      }
      const indent = bodyLine.search(/\S/);
      if (indent <= stepIndent) break;
      body.push(bodyLine);
    }

    const stepLines = [stepLine, ...body];
    const hasVersionFile = stepLines.some((entry) => BUN_VERSION_FILE_PIN.test(entry));
    const hardcodedOffset = stepLines.findIndex((entry) => HARDCODED_BUN_VERSION_KEY.test(entry));

    if (hardcodedOffset >= 0) {
      issues.push({
        file,
        line: stepStart + 1 + hardcodedOffset,
        pin: "bun-version",
        version: "hardcoded (use bun-version-file: .bun-version)",
      });
    }
    if (!hasVersionFile) {
      issues.push({
        file,
        line: i + 1,
        pin: "bun-version-file",
        version: "missing (expected .bun-version)",
      });
    }
  }

  return issues;
}

export function collectBunVersionDrift(repoRoot: string): {
  canonical: string;
  drift: BunVersionDrift[];
} {
  const bunVersionPath = join(repoRoot, CANONICAL_BUN_VERSION_FILE);
  if (!existsSync(bunVersionPath)) {
    throw new Error(
      `${CANONICAL_BUN_VERSION_FILE} is the canonical Bun version file and must contain a Bun version.`,
    );
  }
  const canonical = canonicalBunVersionFromBunVersionFile(readFileSync(bunVersionPath, "utf8"));

  const packageJsonPath = join(repoRoot, "package.json");
  const packageJsonText = readFileSync(packageJsonPath, "utf8");
  const packageManagerVersion = canonicalBunVersionFromPackageJsonText(packageJsonText);

  const drift: BunVersionDrift[] = [];
  if (packageManagerVersion !== canonical) {
    const index = packageJsonText.indexOf(`"packageManager"`);
    drift.push({
      file: "package.json",
      line: index >= 0 ? lineNumber(packageJsonText, index) : 1,
      pin: "packageManager",
      version: packageManagerVersion,
    });
  }

  const files: string[] = [];
  walk(repoRoot, files);

  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (text.includes("\0")) continue;
    const relativePath = toPosixPath(relative(repoRoot, file));
    if (relativePath === CANONICAL_BUN_VERSION_FILE) continue;
    drift.push(...hardcodedBunVersionsInText(relativePath, text, canonical));
    if (isGithubWorkflowYamlPath(relativePath)) {
      drift.push(...setupBunPinIssuesInWorkflow(relativePath, text));
    }
  }

  const environmentPath = join(repoRoot, ".cursor", "environment.json");
  if (existsSync(environmentPath)) {
    const relativePath = toPosixPath(relative(repoRoot, environmentPath));
    if (!files.includes(environmentPath)) {
      const text = readFileSync(environmentPath, "utf8");
      drift.push(...hardcodedBunVersionsInText(relativePath, text, canonical));
    }
  }

  drift.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { canonical, drift };
}

export function formatBunVersionDrift(canonical: string, drift: BunVersionDrift[]): string {
  const header = `Bun version drift: hard-coded Bun version disagrees with ${CANONICAL_BUN_VERSION_FILE} (canonical file; version is ${canonical}).`;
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

function isPackageManagerPin(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 40), index);
  return /"packageManager"\s*:\s*"$/.test(before);
}

function toPosixPath(file: string): string {
  return file.replaceAll("\\", "/");
}

function setupBunStepStartIndex(lines: string[], usesIndex: number): number {
  const usesLine = lines[usesIndex];
  if (usesLine && STEP_LIST_ITEM.test(usesLine)) return usesIndex;
  for (let i = usesIndex - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line || line.trim() === "") continue;
    if (STEP_LIST_ITEM.test(line)) return i;
  }
  return usesIndex;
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
