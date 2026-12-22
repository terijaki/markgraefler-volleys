import { describe, expect, it } from "bun:test";
import { formatUnitCiSummaryMarkdown, parseJUnitXml, type JUnitReport } from "./ci-test-summary";

const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="4" assertions="4" failures="0" skipped="0" time="0.01">
  <testsuite name="sample.test.ts" tests="4" assertions="4" failures="0" skipped="0" time="0.01">
    <testcase name="suite &gt; nested &gt; fast case" classname="sample.test.ts" time="0.001" assertions="1" />
    <testcase name="suite &gt; nested &gt; slow case" classname="sample.test.ts" time="0.250" assertions="1" />
    <testcase name="suite &gt; other case" classname="sample.test.ts" time="0.010" assertions="1" />
    <testcase name="standalone case" classname="sample.test.ts" time="0.002" assertions="1" />
  </testsuite>
</testsuites>
`;

const sampleReport: JUnitReport = parseJUnitXml(sampleXml);

describe("ci-test-summary", () => {
  it("parses Bun flat JUnit XML into counts and testcases", () => {
    expect(sampleReport.tests).toBe(4);
    expect(sampleReport.passed).toBe(4);
    expect(sampleReport.failures).toBe(0);
    expect(sampleReport.skipped).toBe(0);
    expect(sampleReport.testcases).toHaveLength(4);
    expect(sampleReport.testcases[0]).toMatchObject({
      title: "fast case",
      status: "passed",
      ancestors: ["suite", "nested"],
      timeSeconds: 0.001,
    });
  });

  it("formats unit summary with metrics and slowest table", () => {
    const markdown = formatUnitCiSummaryMarkdown(sampleReport);
    expect(markdown).toContain("## ✅ Unit tests (bun test)");
    expect(markdown).toContain("| **Passed** | 4 |");
    expect(markdown).toContain("### Slowest tests");
    expect(markdown).toContain("| suite > nested > slow case | 250 ms |");
  });

  it("marks failed and skipped cases from JUnit body elements", () => {
    const report = parseJUnitXml(`<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="2" failures="1" skipped="1" time="0.01">
  <testsuite name="x.test.ts" tests="2" failures="1" skipped="1" time="0.01">
    <testcase name="suite &gt; boom" classname="x.test.ts" time="0.001" assertions="1">
      <failure message="expected 1 to be 2">stack</failure>
    </testcase>
    <testcase name="suite &gt; later" classname="x.test.ts" time="0.001" assertions="0">
      <skipped />
    </testcase>
  </testsuite>
</testsuites>`);
    expect(report.passed).toBe(0);
    expect(report.failures).toBe(1);
    expect(report.skipped).toBe(1);
    expect(report.testcases.map((c) => c.status)).toEqual(["failed", "skipped"]);

    const markdown = formatUnitCiSummaryMarkdown(report);
    expect(markdown).toContain("## ❌ Unit tests (bun test)");
    expect(markdown).toContain("### Failed tests");
    expect(markdown).toContain("- suite > boom");
  });

  it("decodes XML entities in a single pass without double-unescaping", () => {
    const report = parseJUnitXml(`<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="1" failures="0" skipped="0" time="0.01">
  <testsuite name="x.test.ts" tests="1" failures="0" skipped="0" time="0.01">
    <testcase name="suite &amp;gt; literal &amp;quot;quoted&amp;quot;" classname="x.test.ts" time="0.001" assertions="1" />
  </testsuite>
</testsuites>`);
    expect(report.testcases[0]?.name).toBe("suite &gt; literal &quot;quoted&quot;");
    expect(report.testcases[0]?.title).toBe("suite &gt; literal &quot;quoted&quot;");
  });
});
