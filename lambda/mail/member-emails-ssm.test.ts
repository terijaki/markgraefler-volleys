/**
 * Unit tests for SSM member-email loading: path pagination and in-memory TTL cache.
 * Uses synthetic slugs/emails only — never real private addresses.
 */

import { beforeEach, describe, expect, it } from "vite-plus/test";
import { GetParametersByPathCommand, SSMClient } from "@aws-sdk/client-ssm";
import { mockClient } from "aws-sdk-client-mock";
import {
  fetchMemberEmailsBySlug,
  getCachedMemberEmailsBySlug,
  resetMemberEmailCache,
} from "./member-emails-ssm";

const ssmMock = mockClient(SSMClient);
const PREFIX = "/mv/test/member-emails/";

describe("fetchMemberEmailsBySlug", () => {
  beforeEach(() => {
    ssmMock.reset();
    resetMemberEmailCache();
  });

  it("paginates GetParametersByPath across multiple NextToken pages", async () => {
    ssmMock
      .on(GetParametersByPathCommand)
      .resolvesOnce({
        Parameters: [
          { Name: `${PREFIX}member.one`, Value: "member-one@example.com" },
          { Name: `${PREFIX}member.two`, Value: "member-two@example.com" },
        ],
        NextToken: "page-2",
      })
      .resolvesOnce({
        Parameters: [{ Name: `${PREFIX}member.three`, Value: "member-three@example.com" }],
        NextToken: "page-3",
      })
      .resolvesOnce({
        Parameters: [{ Name: `${PREFIX}member.four`, Value: "member-four@example.com" }],
      });

    const ssm = new SSMClient({ region: "eu-central-1" });
    const emails = await fetchMemberEmailsBySlug(ssm, PREFIX);

    expect(ssmMock.commandCalls(GetParametersByPathCommand)).toHaveLength(3);
    const tokens = ssmMock
      .commandCalls(GetParametersByPathCommand)
      .map((call) => call.args[0].input.NextToken);
    expect(tokens).toEqual([undefined, "page-2", "page-3"]);

    expect(Object.fromEntries(emails)).toEqual({
      "member.one": "member-one@example.com",
      "member.two": "member-two@example.com",
      "member.three": "member-three@example.com",
      "member.four": "member-four@example.com",
    });
  });
});

describe("getCachedMemberEmailsBySlug", () => {
  beforeEach(() => {
    ssmMock.reset();
    resetMemberEmailCache();
  });

  it("serves cached values within TTL without re-calling SSM", async () => {
    ssmMock.on(GetParametersByPathCommand).resolves({
      Parameters: [{ Name: `${PREFIX}member.one`, Value: "member-one@example.com" }],
    });

    const ssm = new SSMClient({ region: "eu-central-1" });
    const ttlMs = 60_000;
    const t0 = 1_000_000;

    const first = await getCachedMemberEmailsBySlug({ ssm, prefix: PREFIX, nowMs: t0, ttlMs });
    const second = await getCachedMemberEmailsBySlug({
      ssm,
      prefix: PREFIX,
      nowMs: t0 + ttlMs - 1,
      ttlMs,
    });

    expect(ssmMock.commandCalls(GetParametersByPathCommand)).toHaveLength(1);
    expect(second).toBe(first);
    expect(first.get("member.one")).toBe("member-one@example.com");
  });

  it("refreshes from SSM after the TTL expires", async () => {
    ssmMock
      .on(GetParametersByPathCommand)
      .resolvesOnce({
        Parameters: [{ Name: `${PREFIX}member.one`, Value: "member-one@example.com" }],
      })
      .resolvesOnce({
        Parameters: [{ Name: `${PREFIX}member.one`, Value: "member-one-updated@example.com" }],
      });

    const ssm = new SSMClient({ region: "eu-central-1" });
    const ttlMs = 60_000;
    const t0 = 1_000_000;

    const first = await getCachedMemberEmailsBySlug({ ssm, prefix: PREFIX, nowMs: t0, ttlMs });
    const refreshed = await getCachedMemberEmailsBySlug({
      ssm,
      prefix: PREFIX,
      nowMs: t0 + ttlMs,
      ttlMs,
    });

    expect(ssmMock.commandCalls(GetParametersByPathCommand)).toHaveLength(2);
    expect(first.get("member.one")).toBe("member-one@example.com");
    expect(refreshed.get("member.one")).toBe("member-one-updated@example.com");
  });
});
