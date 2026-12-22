/** One testcase from Bun's `--reporter=junit --reporter-junit-suites=flat` output. */
export type JUnitTestCase = {
  /** Flat name, e.g. `describe title > nested > it title`. */
  name: string;
  status: "passed" | "failed" | "skipped";
  /** Duration in seconds from the JUnit `time` attribute, when present. */
  timeSeconds?: number;
  /** Ancestor describe titles derived by splitting `name` on ` > `. */
  ancestors: string[];
  /** Final segment of `name` (the `it(...)` / `test(...)` title). */
  title: string;
};

export type JUnitReport = {
  tests: number;
  failures: number;
  skipped: number;
  /** Passed = tests - failures - skipped (Bun does not emit a passed count). */
  passed: number;
  testcases: JUnitTestCase[];
};

/** Single-pass XML unescape so `&amp;gt;` stays `&gt;` (CodeQL js/double-escaping). */
function decodeXmlEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity] ?? entity);
}

const XML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

function attributeValue(attrs: string, name: string): string | undefined {
  const match = attrs.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? decodeXmlEntities(match[1]) : undefined;
}

function testCaseStatus(inner: string | undefined): JUnitTestCase["status"] {
  if (!inner) return "passed";
  if (/<failure[\s/>]/.test(inner) || /<error[\s/>]/.test(inner)) {
    return "failed";
  }
  if (/<skipped[\s/>]/.test(inner)) return "skipped";
  return "passed";
}

/**
 * Parse Bun 1.5 JUnit XML (`--reporter=junit`, preferably `--reporter-junit-suites=flat`).
 */
export function parseJUnitXml(xml: string): JUnitReport {
  const suitesMatch = xml.match(/<testsuites\b([^>]*)>/);
  const suitesAttrs = suitesMatch?.[1] ?? "";
  const tests = Number(attributeValue(suitesAttrs, "tests") ?? "0");
  const failures = Number(attributeValue(suitesAttrs, "failures") ?? "0");
  const skipped = Number(attributeValue(suitesAttrs, "skipped") ?? "0");

  const testcases: JUnitTestCase[] = [];
  const caseRegex = /<testcase\b([^>]*)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of xml.matchAll(caseRegex)) {
    const attrs = match[1];
    const name = attributeValue(attrs, "name");
    if (!name) continue;
    const timeRaw = attributeValue(attrs, "time");
    const timeSeconds = timeRaw != null && timeRaw !== "" ? Number(timeRaw) : undefined;
    const parts = name
      .split(" > ")
      .map((part) => part.trim())
      .filter(Boolean);
    const title = parts.at(-1) ?? name;
    const ancestors = parts.slice(0, -1);
    testcases.push({
      name,
      status: testCaseStatus(match[2]),
      timeSeconds: Number.isFinite(timeSeconds) ? timeSeconds : undefined,
      ancestors,
      title,
    });
  }

  const passed = Math.max(0, tests - failures - skipped);
  return { tests, failures, skipped, passed, testcases };
}

function formatDurationSeconds(timeSeconds: number | undefined): string {
  if (timeSeconds == null) return "—";
  const durationMs = timeSeconds * 1000;
  if (durationMs < 1000) return `${durationMs.toFixed(0)} ms`;
  return `${timeSeconds.toFixed(2)} s`;
}

export function formatUnitCiSummaryMarkdown(report: JUnitReport): string {
  const success = report.failures === 0;
  const icon = success ? "✅" : "❌";
  const resultLabel = success ? "Passed" : "Failed";

  const lines = [
    `## ${icon} Unit tests (bun test)`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| **Result** | ${resultLabel} |`,
    `| **Total** | ${report.tests} |`,
    `| **Passed** | ${report.passed} |`,
    `| **Failed** | ${report.failures} |`,
    `| **Skipped** | ${report.skipped} |`,
  ];

  const failedTests = report.testcases.filter((testcase) => testcase.status === "failed");
  if (failedTests.length > 0) {
    lines.push("", "### Failed tests", "");
    for (const testcase of failedTests.slice(0, 20)) {
      lines.push(`- ${testcase.name}`);
    }
    if (failedTests.length > 20) {
      lines.push(`- … and ${failedTests.length - 20} more`);
    }
  }

  const slowTests = report.testcases
    .filter((testcase) => testcase.timeSeconds != null)
    .sort((left, right) => (right.timeSeconds ?? 0) - (left.timeSeconds ?? 0))
    .slice(0, 8);

  if (slowTests.length > 0) {
    lines.push("", "### Slowest tests", "", "| Test | Duration |", "| --- | --- |");
    for (const testcase of slowTests) {
      lines.push(`| ${testcase.name} | ${formatDurationSeconds(testcase.timeSeconds)} |`);
    }
  }

  return `${lines.join("\n")}\n`;
}
