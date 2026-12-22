#!/usr/bin/env bun
/**
 * Append a GitHub Actions job summary for `bun test` runs.
 *
 * Usage:
 *   bun scripts/github-actions/write-ci-test-summary.ts junit-unit.xml
 *
 * Expects Bun 1.5 JUnit XML from:
 *   bun test --reporter=junit --reporter-outfile=... --reporter-junit-suites=flat
 */

import { appendFileSync, readFileSync } from "node:fs";
import { formatUnitCiSummaryMarkdown, parseJUnitXml, type JUnitReport } from "./ci-test-summary";

const reportPath = process.argv[2] ?? "junit-unit.xml";

let report: JUnitReport;
try {
  report = parseJUnitXml(readFileSync(reportPath, "utf8"));
} catch (error) {
  const markdown = `\n## ⚠️ Unit test summary\n\nCould not read JUnit report at \`${reportPath}\`: ${String(error)}\n`;
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, markdown);
  } else {
    process.stdout.write(markdown);
  }
  process.exit(0);
}

const markdown = `\n${formatUnitCiSummaryMarkdown(report)}\n`;
const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (summaryPath) {
  appendFileSync(summaryPath, markdown);
} else {
  process.stdout.write(markdown);
}
