/**
 * Tests for the mail-forward Lambda handler.
 *
 * Tests focus on externally observable behavior:
 *   - Unknown alias → silent drop
 *   - Known alias → forward to privateEmail (from SSM)
 *   - Multiple To addresses → all resolved and forwarded when no envelope recipient is known
 *   - SES stores one copy per recipient → forward only that copy's Received for= address
 *   - Group aliases: expansion, zero-member drop, info@ union
 *   - MIME rewrite: From rewritten, Reply-To added
 */

import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { mockClient } from "aws-sdk-client-mock";

// ── Environment setup (must happen before module import) ─────────────────────
process.env.MEMBER_EMAILS_SSM_PREFIX = "/mv/test/member-emails/";
process.env.FORWARD_FROM_EMAIL = "postmaster@markgraefler-volleys.de";
process.env.RECIPIENT_DOMAIN = "markgraefler-volleys.de";
process.env.BRANCH_NAME = "";

vi.mock("../utils/sentry", () => ({
  Sentry: {
    addBreadcrumb: vi.fn(),
    captureException: vi.fn(),
    setMeasurement: vi.fn(),
    wrapHandler: (fn: unknown) => fn,
  },
}));

import { Sentry } from "../utils/sentry";
import { resetMemberEmailCache } from "./member-emails-ssm";

// ── AWS SDK mocks ────────────────────────────────────────────────────────────
const s3Mock = mockClient(S3Client);
const sesMock = mockClient(SESv2Client);

function getForwardCalls() {
  return sesMock.commandCalls(SendEmailCommand).filter((call) => call.args[0].input.Content?.Raw);
}

function getNotificationCalls() {
  return sesMock
    .commandCalls(SendEmailCommand)
    .filter((call) => call.args[0].input.Content?.Simple);
}

// ── Synthetic members + private emails (never real private addresses) ────────
const {
  membersBySlug,
  trainerSlugs,
  privateEmailsBySlug,
  resetSyntheticDirectory,
  seedMember,
  seedMembersFromProxyLookup,
} = vi.hoisted(() => {
  const membersBySlug = new Map<
    string,
    { slug: string; name: string; isTrainer: boolean; roleTitle?: string }
  >();
  const trainerSlugs: string[] = [];
  const privateEmailsBySlug = new Map<string, string>();

  function resetSyntheticDirectory() {
    membersBySlug.clear();
    trainerSlugs.length = 0;
    privateEmailsBySlug.clear();
  }

  function seedMember(input: {
    slug: string;
    name?: string;
    isTrainer?: boolean;
    privateEmail?: string | null;
  }) {
    membersBySlug.set(input.slug, {
      slug: input.slug,
      name: input.name ?? input.slug,
      isTrainer: Boolean(input.isTrainer),
    });
    if (input.isTrainer && !trainerSlugs.includes(input.slug)) {
      trainerSlugs.push(input.slug);
    }
    if (input.privateEmail) {
      privateEmailsBySlug.set(input.slug, input.privateEmail);
    } else if (input.privateEmail === null) {
      privateEmailsBySlug.delete(input.slug);
    }
  }

  function seedMembersFromProxyLookup(
    member: {
      id?: string;
      proxyEmail: string;
      privateEmail?: string;
    } | null,
  ) {
    if (!member) return;
    const local = member.proxyEmail.split("@")[0] ?? "";
    const slug = local.split("+")[0] ?? local;
    seedMember({
      slug,
      privateEmail: member.privateEmail,
    });
  }

  return {
    membersBySlug,
    trainerSlugs,
    privateEmailsBySlug,
    resetSyntheticDirectory,
    seedMember,
    seedMembersFromProxyLookup,
  };
});

vi.mock("@/app/src/content/members", () => ({
  getMember: (slug: string) => membersBySlug.get(slug) ?? null,
  listTrainerSlugs: () => [...trainerSlugs],
}));

vi.mock("./member-emails-ssm", async () => {
  const actual = await vi.importActual<typeof import("./member-emails-ssm")>("./member-emails-ssm");
  return {
    ...actual,
    getCachedMemberEmailsBySlug: vi.fn(async () => new Map(privateEmailsBySlug)),
  };
});

const makeMime = (to: string, from = "sender@example.com") =>
  [`From: ${from}`, `To: ${to}`, "Subject: Test", "MIME-Version: 1.0", "", "Hello world"].join(
    "\n",
  );

const makeEvent = (s3Key: string) => ({
  detail: {
    bucket: { name: "test-inbound-bucket" },
    object: { key: s3Key },
  },
});

const mockLambdaContext = {
  functionName: "mail-forward",
  functionVersion: "$LATEST",
  invokedFunctionArn: "arn:aws:lambda:eu-central-1:123:function:mail-forward",
  memoryLimitInMB: "256",
  awsRequestId: "test-request-id",
  logGroupName: "/aws/lambda/mail-forward",
  logStreamName: "2024/01/01/[$LATEST]test",
  getRemainingTimeInMillis: () => 30000,
  done: vi.fn(),
  fail: vi.fn(),
  succeed: vi.fn(),
  callbackWaitsForEmptyEventLoop: false,
};

// ── Tests ────────────────────────────────────────────────────────────────────

type MailForwardResult = { statusCode: number; body: string };
type MailForwardHandler = (event: unknown, context: unknown) => Promise<MailForwardResult>;

describe("mail-forward Lambda", () => {
  let handler: MailForwardHandler;

  beforeEach(async () => {
    process.env.FORWARD_FROM_EMAIL = "postmaster@markgraefler-volleys.de";
    process.env.RECIPIENT_DOMAIN = "markgraefler-volleys.de";
    process.env.BRANCH_NAME = "";
    process.env.MEMBER_EMAILS_SSM_PREFIX = "/mv/test/member-emails/";
    vi.resetModules();
    resetMemberEmailCache();
    resetSyntheticDirectory();

    s3Mock.reset();
    sesMock.reset();

    // Default: S3 returns a test MIME email addressed to an individual alias
    s3Mock.on(GetObjectCommand).resolves({
      Body: {
        transformToString: vi
          .fn()
          .mockResolvedValue(makeMime("max.mustermann@markgraefler-volleys.de")),
      } as never,
    });

    // Default: SES send succeeds
    sesMock.on(SendEmailCommand).resolves({ MessageId: "test-message-id" });

    const mod = await import("./mail-forward");
    handler = mod.handler as MailForwardHandler;
    vi.mocked(Sentry.captureException).mockClear();
  });

  describe("unknown alias", () => {
    test("silently drops when proxyEmail slug is not in content", async () => {
      resetSyntheticDirectory();

      const result = await handler(
        makeEvent("emails/test-unknown.eml"),
        mockLambdaContext as never,
      );

      expect(getForwardCalls()).toHaveLength(0);
      expect(result).toMatchObject({ statusCode: 200, body: expect.stringContaining("dropped") });
    });

    test("silently drops when member exists but has no privateEmail", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: undefined,
      });

      const result = await handler(
        makeEvent("emails/test-no-private.eml"),
        mockLambdaContext as never,
      );

      expect(getForwardCalls()).toHaveLength(0);
      expect(result).toMatchObject({ statusCode: 200, body: expect.stringContaining("dropped") });
    });
  });

  describe("individual alias forwarding", () => {
    test("forwards email to privateEmail when alias matches", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });

      const result = await handler(makeEvent("emails/test-match.eml"), mockLambdaContext as never);

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["max@example.com"]);
      expect(sesCalls[0].args[0].input.FromEmailAddress).toBe("postmaster@markgraefler-volleys.de");
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
    });

    test("rewrites From header to forward-from address in MIME", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });

      await handler(makeEvent("emails/rewrite-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(/^From: postmaster@markgraefler-volleys\.de$/im);
    });

    test("removes DKIM-Signature headers before forwarding", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              [
                "DKIM-Signature: v=1; a=rsa-sha256; d=example.com; s=selector1; h=from:to:subject; b=abc123",
                "DKIM-Signature: v=1; a=rsa-sha256; d=gmx.net; s=selector2; h=from:to:subject; b=def456",
                "From: sender@example.com",
                "To: max.mustermann@markgraefler-volleys.de",
                "Subject: Test",
                "",
                "Hello world",
              ].join("\n"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/dkim-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).not.toMatch(/^DKIM-Signature:/im);
      expect(getForwardCalls()).toHaveLength(1);
    });

    test("removes original Return-Path before forwarding", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              [
                "Return-Path: <mail@example.com>",
                "From: mail@example.com",
                "To: max.mustermann@markgraefler-volleys.de",
                "Subject: Test",
                "",
                "Hello world",
              ].join("\n"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/return-path-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).not.toMatch(/^Return-Path:/im);
      expect(rawMime).toMatch(/^From: postmaster@markgraefler-volleys\.de$/im);
    });

    test("in dev, strips branch plus-suffix before content and SSM lookup", async () => {
      // Inbound To: uses max.mustermann+feat-x@…; content + SSM keys use the
      // bare slug max.mustermann. BRANCH_NAME must be set so the suffix strips.
      vi.resetModules();
      process.env.BRANCH_NAME = "feat-x";
      process.env.FORWARD_FROM_EMAIL = "postmaster@markgraefler-volleys.de";
      process.env.RECIPIENT_DOMAIN = "markgraefler-volleys.de";
      process.env.MEMBER_EMAILS_SSM_PREFIX = "/mv/test/member-emails/";

      s3Mock.reset();
      sesMock.reset();
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(makeMime("max.mustermann+feat-x@markgraefler-volleys.de")),
        } as never,
      });
      sesMock.on(SendEmailCommand).resolves({ MessageId: "test-message-id" });

      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann+feat-x@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });

      const { handler: branchHandler } = await import("./mail-forward");
      const result = await (branchHandler as MailForwardHandler)(
        makeEvent("emails/test-dev-branch.eml"),
        mockLambdaContext as never,
      );

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["max@example.com"]);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
    });

    test("in dev, matches new.markgraefler-volleys.de and strips the branch suffix for member lookup", async () => {
      vi.resetModules();
      process.env.FORWARD_FROM_EMAIL = "postmaster@new.markgraefler-volleys.de";
      process.env.RECIPIENT_DOMAIN = "new.markgraefler-volleys.de";
      process.env.BRANCH_NAME = "feat-x";

      s3Mock.reset();
      sesMock.reset();
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(makeMime("max.mustermann+feat-x@new.markgraefler-volleys.de")),
        } as never,
      });
      sesMock.on(SendEmailCommand).resolves({ MessageId: "test-message-id" });
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann+feat-x@new.markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });

      const { handler: devHandler } = await import("./mail-forward");
      const result = await (devHandler as MailForwardHandler)(
        makeEvent("emails/test-dev-domain.eml"),
        mockLambdaContext as never,
      );

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.FromEmailAddress).toBe(
        "postmaster@new.markgraefler-volleys.de",
      );
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["max@example.com"]);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
    });

    test("adds Reply-To with original sender in forwarded MIME", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime("max.mustermann@markgraefler-volleys.de", "original.sender@example.com"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/reply-to-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(/^From: postmaster@markgraefler-volleys\.de$/im);
      expect(rawMime).toMatch(/^Reply-To: original\.sender@example\.com$/im);
    });

    test("quotes Reply-To display name when sender name contains comma", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de",
                "Volleyball Team, Muellheim <sender@example.com>",
              ),
            ),
        } as never,
      });

      await handler(makeEvent("emails/reply-to-comma-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(/^Reply-To: "Volleyball Team, Muellheim" <sender@example\.com>$/im);
    });

    test("replaces existing Reply-To header with sanitized original sender", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              [
                "From: sender@example.com",
                "To: max.mustermann@markgraefler-volleys.de",
                "Reply-To: broken reply <broken@example.com>",
                "Subject: Test",
                "",
                "Hello world",
              ].join("\n"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/replace-reply-to-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).not.toMatch(/^Reply-To: broken reply/im);
      expect(rawMime).toMatch(/^Reply-To: sender@example\.com$/im);
    });

    test("strips Cc and Bcc headers before forwarding", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              [
                "From: sender@example.com",
                "To: max.mustermann@markgraefler-volleys.de",
                "Cc: cc@example.com",
                "Bcc: bcc@example.com",
                "Subject: Test",
                "",
                "Hello world",
              ].join("\n"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/strip-cc-bcc-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).not.toMatch(/^Cc:/im);
      expect(rawMime).not.toMatch(/^Bcc:/im);
    });

    test("trims whitespace from destination email address", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: " max@example.com ",
      });

      await handler(makeEvent("emails/trim-target-test.eml"), mockLambdaContext as never);

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["max@example.com"]);
    });

    test("strips internal whitespace from destination email address", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max @example.com",
      });

      await handler(makeEvent("emails/internal-whitespace-target.eml"), mockLambdaContext as never);

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["max@example.com"]);
    });

    test("strips folded To header continuations after rewrite", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              [
                "From: sender@example.com",
                "To: other@example.com,",
                " max.mustermann@markgraefler-volleys.de",
                "Subject: Test",
                "",
                "Hello world",
              ].join("\n"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/folded-to-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(/^To: max@example\.com$/im);
      expect(rawMime).not.toMatch(/other@example\.com/im);
    });

    test("skips member with invalid privateEmail and forwards to valid ones", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "not-an-email",
      });

      const result = await handler(
        makeEvent("emails/invalid-private-email.eml"),
        mockLambdaContext as never,
      );

      expect(getForwardCalls()).toHaveLength(0);
      expect(result).toMatchObject({ statusCode: 200, body: expect.stringContaining("dropped") });
    });

    test("reports SES header context to Sentry on forward failure", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de",
                '"Max Mustermann" <sender@example.com>',
              ),
            ),
        } as never,
      });
      sesMock.on(SendEmailCommand).rejects(new Error("Domain contains control or whitespace"));

      await expect(
        handler(makeEvent("emails/sentry-context-test.eml"), mockLambdaContext as never),
      ).rejects.toThrow("All forwards failed");

      expect(Sentry.captureException).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          extra: expect.objectContaining({
            originalFrom: '"Max Mustermann" <sender@example.com>',
            rewrittenFrom: expect.stringContaining("postmaster@markgraefler-volleys.de"),
            replyTo: expect.stringContaining("sender@example.com"),
            target: "max@example.com",
          }),
        }),
      );
    });

    test("includes original sender name in From display name", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de",
                '"Max Mustermann" <max.mustermann@example.com>',
              ),
            ),
        } as never,
      });

      await handler(makeEvent("emails/from-display-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(/^From: "Max Mustermann" <postmaster@markgraefler-volleys\.de>$/im);
      expect(rawMime).toMatch(/^Reply-To: "Max Mustermann" <max\.mustermann@example\.com>$/im);
    });

    test("preserves RFC 2047 encoded sender name in forwarded headers", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de",
                "=?UTF-8?Q?M=C3=BCller?= <mueller@gmx.de>",
              ),
            ),
        } as never,
      });

      await handler(makeEvent("emails/rfc2047-from-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(
        /^From: =\?UTF-8\?Q\?M=C3=BCller\?= <postmaster@markgraefler-volleys\.de>$/im,
      );
      expect(rawMime).toMatch(/^Reply-To: =\?UTF-8\?Q\?M=C3=BCller\?= <mueller@gmx\.de>$/im);
    });

    test("sanitizes angle address in preserved RFC 2047 Reply-To", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de",
                "=?UTF-8?Q?M=C3=BCller?= <mueller @gmx.de>",
              ),
            ),
        } as never,
      });

      await handler(makeEvent("emails/rfc2047-reply-to-sanitize.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(/^Reply-To: =\?UTF-8\?Q\?M=C3=BCller\?= <mueller@gmx\.de>$/im);
    });

    test("RFC 2047-encodes question marks in display names", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime("max.mustermann@markgraefler-volleys.de", "Müller? <sender@example.com>"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/question-mark-reply-to.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(/^Reply-To: =\?UTF-8\?Q\?M=C3=BCller=3F\?= <sender@example\.com>$/im);
    });

    test("splits long non-ASCII display names into multiple RFC 2047 encoded-words", async () => {
      const longName = "Müller ".repeat(12).trim();
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de",
                `${longName} <sender@example.com>`,
              ),
            ),
        } as never,
      });

      await handler(makeEvent("emails/long-unicode-reply-to.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      const replyToLine = rawMime.match(/^Reply-To: (.+)$/im)?.[1] ?? "";
      const encodedWords = replyToLine.match(/=\?UTF-8\?Q\?[^?]+\?=/g) ?? [];
      expect(encodedWords.length).toBeGreaterThan(1);
      for (const word of encodedWords) {
        expect(word.length).toBeLessThanOrEqual(75);
      }
    });

    test("RFC 2047-encodes non-ASCII sender names when rebuilding Reply-To", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime("max.mustermann@markgraefler-volleys.de", "Müller <mueller@gmx.de>"),
            ),
        } as never,
      });

      await handler(makeEvent("emails/unicode-reply-to-test.eml"), mockLambdaContext as never);

      const rawMime = Buffer.from(
        getForwardCalls()[0].args[0].input.Content!.Raw!.Data!,
      ).toString();
      expect(rawMime).toMatch(
        /^From: =\?UTF-8\?Q\?M=C3=BCller\?= <postmaster@markgraefler-volleys\.de>$/im,
      );
      expect(rawMime).toMatch(/^Reply-To: =\?UTF-8\?Q\?M=C3=BCller\?= <mueller@gmx\.de>$/im);
    });

    test("sanitizes FromEmailAddress in SES API call", async () => {
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });

      await handler(makeEvent("emails/from-api-sanitize-test.eml"), mockLambdaContext as never);

      expect(getForwardCalls()[0].args[0].input.FromEmailAddress).toBe(
        "postmaster@markgraefler-volleys.de",
      );
    });

    test("forwards to all matching To addresses in a single email", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de, erika.mustermann@markgraefler-volleys.de",
              ),
            ),
        } as never,
      });
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      seedMembersFromProxyLookup({
        id: "m2",
        proxyEmail: "erika.mustermann@markgraefler-volleys.de",
        privateEmail: "erika@example.com",
      });

      const result = await handler(makeEvent("emails/multi-to.eml"), mockLambdaContext as never);

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(2);
      const destinations = sesCalls.map((c) => c.args[0].input.Destination!.ToAddresses![0]);
      expect(destinations).toContain("max@example.com");
      expect(destinations).toContain("erika@example.com");
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 2" });
    });

    test("deduplicates duplicate aliases from To header and forwards only once", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              makeMime(
                "max.mustermann@markgraefler-volleys.de, max.mustermann@markgraefler-volleys.de",
              ),
            ),
        } as never,
      });
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });

      const result = await handler(
        makeEvent("emails/multi-to-dedupe.eml"),
        mockLambdaContext as never,
      );

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["max@example.com"]);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
    });

    test("prefers X-Original-To over To list to avoid duplicate forwarding", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              [
                "From: sender@example.com",
                "To: max.mustermann@markgraefler-volleys.de, erika.mustermann@markgraefler-volleys.de, john.doe@markgraefler-volleys.de",
                "X-Original-To: erika.mustermann@markgraefler-volleys.de",
                "Subject: Test",
                "",
                "Hello world",
              ].join("\n"),
            ),
        } as never,
      });
      seedMembersFromProxyLookup({
        id: "m2",
        proxyEmail: "erika.mustermann@markgraefler-volleys.de",
        privateEmail: "erika@example.com",
      });

      const result = await handler(
        makeEvent("emails/multi-to-original-to.eml"),
        mockLambdaContext as never,
      );

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["erika@example.com"]);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
    });

    test("forwards once per SES copy when the same To list is stored per recipient", async () => {
      // SES writes one S3 object per RCPT TO. Each object keeps the full To list
      // and differs by the inbound-smtp Received `for=` address. Forwarding every
      // To address on every copy delivers N copies to each person.
      const aliases = [
        {
          proxyEmail: "max.mustermann@markgraefler-volleys.de",
          id: "m1",
          privateEmail: "max@example.com",
        },
        {
          proxyEmail: "erika.mustermann@markgraefler-volleys.de",
          id: "m2",
          privateEmail: "erika@example.com",
        },
      ];
      for (const alias of aliases) {
        seedMembersFromProxyLookup(alias);
      }
      for (const item of [{ id: "t1", privateEmail: "trainer@example.com" }] as Array<{
        id: string;
        isTrainer?: boolean;
        privateEmail?: string;
      }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }

      const destinations: string[] = [];
      for (const alias of aliases) {
        s3Mock.reset();
        s3Mock.on(GetObjectCommand).resolves({
          Body: {
            transformToString: vi
              .fn()
              .mockResolvedValue(
                [
                  "Received: by mail-oo1-f46.google.com with SMTP id abc",
                  " for <info@markgraefler-volleys.de>; Wed, 21 Oct 2026 10:23:49 +0000 (UTC)",
                  "Received: from mail-oo1-f46.google.com (mail-oo1-f46.google.com [209.85.161.46])",
                  " by inbound-smtp.eu-central-1.amazonaws.com with SMTP id abc123",
                  ` for ${alias.proxyEmail};`,
                  " Wed, 21 Oct 2026 10:23:50 +0000 (UTC)",
                  "From: volker@example.com",
                  "To: info@markgraefler-volleys.de, max.mustermann@markgraefler-volleys.de,",
                  " erika.mustermann@markgraefler-volleys.de, lothar@example.com",
                  "Subject: Test",
                  "",
                  "Hello world",
                ].join("\n"),
              ),
          } as never,
        });

        const result = await handler(
          makeEvent(`emails/ses-copy-${alias.id}.eml`),
          mockLambdaContext as never,
        );

        expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
        const sesCalls = getForwardCalls();
        expect(sesCalls).toHaveLength(destinations.length + 1);
        destinations.push(sesCalls[sesCalls.length - 1].args[0].input.Destination!.ToAddresses![0]);
      }

      expect(destinations).toEqual(["max@example.com", "erika@example.com"]);
    });

    test("ignores spoofed non-SES Received for= and falls back to To recipients", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi
            .fn()
            .mockResolvedValue(
              [
                "Received: from evil.example (evil.example [9.9.9.9])",
                " by mail.evil.example with SMTP id spoof",
                " for max.mustermann@markgraefler-volleys.de;",
                " Mon, 21 Oct 2026 10:23:50 +0000 (UTC)",
                "From: sender@example.com",
                "To: max.mustermann@markgraefler-volleys.de, erika.mustermann@markgraefler-volleys.de",
                "Subject: Test",
                "",
                "Hello world",
              ].join("\n"),
            ),
        } as never,
      });
      seedMembersFromProxyLookup({
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });
      seedMembersFromProxyLookup({
        proxyEmail: "erika.mustermann@markgraefler-volleys.de",
        privateEmail: "erika@example.com",
      });

      const result = await handler(
        makeEvent("emails/spoofed-received-for.eml"),
        mockLambdaContext as never,
      );

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(2);
      const destinations = sesCalls.map((call) => call.args[0].input.Destination!.ToAddresses![0]);
      expect(destinations).toContain("max@example.com");
      expect(destinations).toContain("erika@example.com");
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 2" });
    });
  });

  describe("event parsing", () => {
    test("skips events that do not match S3 ObjectCreated shape", async () => {
      const result = await handler(
        { source: "aws.not-s3", detail: {} },
        mockLambdaContext as never,
      );

      expect(s3Mock.commandCalls(GetObjectCommand)).toHaveLength(0);
      expect(result).toMatchObject({ statusCode: 200, body: expect.stringContaining("skipped") });
    });
  });

  describe("oversized message handling", () => {
    test("allows forwarding of messages above the old SES v1 10 MB limit", async () => {
      const largerThanV1LimitMime = [
        "From: sender@example.com",
        "To: max.mustermann@markgraefler-volleys.de",
        "Subject: Large attachment",
        "",
        "A",
      ].join("\n");

      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(largerThanV1LimitMime),
        } as never,
      });
      const byteLengthSpy = vi.spyOn(Buffer, "byteLength").mockReturnValue(11 * 1024 * 1024);
      seedMembersFromProxyLookup({
        id: "m1",
        proxyEmail: "max.mustermann@markgraefler-volleys.de",
        privateEmail: "max@example.com",
      });

      const result = await handler(
        makeEvent("emails/larger-than-v1-limit.eml"),
        mockLambdaContext as never,
      );

      expect(getNotificationCalls()).toHaveLength(0);
      expect(getForwardCalls()).toHaveLength(1);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
      byteLengthSpy.mockRestore();
    });

    test("notifies sender and drops when S3 metadata already exceeds SES v2 forwarding limit", async () => {
      const oversizedMime = [
        "From: sender@example.com",
        "To: max.mustermann@markgraefler-volleys.de",
        "Subject: Huge attachment",
        "",
        "A",
      ].join("\n");

      s3Mock.reset();
      s3Mock
        .on(GetObjectCommand)
        .resolvesOnce({
          Body: {
            transformToString: vi
              .fn()
              .mockRejectedValue(new Error("raw body should not be loaded")),
          } as never,
          ContentLength: 41 * 1024 * 1024,
        })
        .resolves({
          Body: {
            transformToString: vi.fn().mockResolvedValue(oversizedMime),
          } as never,
        });

      const result = await handler(makeEvent("emails/oversized.eml"), mockLambdaContext as never);

      const notifyCalls = getNotificationCalls();
      expect(notifyCalls).toHaveLength(1);
      expect(notifyCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["sender@example.com"]);

      expect(getForwardCalls()).toHaveLength(0);
      expect(result).toMatchObject({ statusCode: 200, body: "dropped: message too large" });
    });

    test("does not notify when sender cannot be parsed reliably", async () => {
      const oversizedMimeWithoutFrom = [
        "To: max.mustermann@markgraefler-volleys.de",
        "Subject: Huge attachment",
        "",
        "A",
      ].join("\n");

      s3Mock.reset();
      s3Mock
        .on(GetObjectCommand)
        .resolvesOnce({
          Body: {
            transformToString: vi
              .fn()
              .mockRejectedValue(new Error("raw body should not be loaded")),
          } as never,
          ContentLength: 41 * 1024 * 1024,
        })
        .resolves({
          Body: {
            transformToString: vi.fn().mockResolvedValue(oversizedMimeWithoutFrom),
          } as never,
        });

      const result = await handler(
        makeEvent("emails/oversized-missing-sender.eml"),
        mockLambdaContext as never,
      );

      expect(getNotificationCalls()).toHaveLength(0);
      expect(getForwardCalls()).toHaveLength(0);
      expect(result).toMatchObject({ statusCode: 200, body: "dropped: message too large" });
    });
  });

  describe("group alias routing", () => {
    test("drops trainer@ when no trainers have a privateEmail configured", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(makeMime("trainer@markgraefler-volleys.de")),
        } as never,
      });
      // byType returns trainers without a privateEmail
      for (const item of [{ id: "t1", isTrainer: true, privateEmail: undefined }] as Array<{
        id: string;
        isTrainer?: boolean;
        privateEmail?: string;
      }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }

      const result = await handler(
        makeEvent("emails/trainer-empty.eml"),
        mockLambdaContext as never,
      );

      expect(getForwardCalls()).toHaveLength(0);
      expect(result).toMatchObject({ statusCode: 200, body: expect.stringContaining("dropped") });
    });

    // Note: BRANCH_NAME is captured as a module-level constant at cold start.
    // Branch-suffix stripping for group aliases (e.g. trainer+feat-x@ → trainer)
    // is covered by the stripBranchSuffix unit tests in member-alias.test.ts.

    test("forwards trainer@ to all trainers with a privateEmail", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(makeMime("trainer@markgraefler-volleys.de")),
        } as never,
      });
      for (const item of [
        { id: "t1", isTrainer: true, privateEmail: "trainer1@example.com" },
        { id: "t2", isTrainer: true, privateEmail: "trainer2@example.com" },
        { id: "t3", isTrainer: true, privateEmail: undefined }, // excluded
      ] as Array<{ id: string; isTrainer?: boolean; privateEmail?: string }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }

      const result = await handler(
        makeEvent("emails/trainer-group.eml"),
        mockLambdaContext as never,
      );

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(2);
      const destinations = sesCalls.map((c) => c.args[0].input.Destination!.ToAddresses![0]);
      expect(destinations).toContain("trainer1@example.com");
      expect(destinations).toContain("trainer2@example.com");
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 2" });
    });

    test("deduplicates group members after email sanitization", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(makeMime("trainer@markgraefler-volleys.de")),
        } as never,
      });
      for (const item of [
        { id: "t1", isTrainer: true, privateEmail: "trainer1@example.com" },
        { id: "t2", isTrainer: true, privateEmail: "trainer1 @example.com" },
      ] as Array<{ id: string; isTrainer?: boolean; privateEmail?: string }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }

      const result = await handler(
        makeEvent("emails/trainer-dedupe-sanitize.eml"),
        mockLambdaContext as never,
      );

      expect(getForwardCalls()).toHaveLength(1);
      expect(getForwardCalls()[0].args[0].input.Destination?.ToAddresses).toEqual([
        "trainer1@example.com",
      ]);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
    });

    test("skips invalid group member emails and forwards to valid ones", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(makeMime("trainer@markgraefler-volleys.de")),
        } as never,
      });
      for (const item of [
        { id: "t1", isTrainer: true, privateEmail: "trainer1@example.com" },
        { id: "t2", isTrainer: true, privateEmail: "not-an-email" },
      ] as Array<{ id: string; isTrainer?: boolean; privateEmail?: string }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }

      const result = await handler(
        makeEvent("emails/trainer-invalid-member.eml"),
        mockLambdaContext as never,
      );

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(1);
      expect(sesCalls[0].args[0].input.Destination?.ToAddresses).toEqual(["trainer1@example.com"]);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
    });

    test("returns partial success when some group forwards fail", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(makeMime("trainer@markgraefler-volleys.de")),
        } as never,
      });
      for (const item of [
        { id: "t1", isTrainer: true, privateEmail: "fail@example.com" },
        { id: "t2", isTrainer: true, privateEmail: "ok@example.com" },
      ] as Array<{ id: string; isTrainer?: boolean; privateEmail?: string }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }
      sesMock
        .on(SendEmailCommand)
        .rejectsOnce(new Error("Domain contains control or whitespace"))
        .resolves({ MessageId: "test-message-id" });

      const result = await handler(
        makeEvent("emails/trainer-partial-failure.eml"),
        mockLambdaContext as never,
      );

      expect(getForwardCalls()).toHaveLength(2);
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 1" });
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });

    test("throws when all group forwards fail", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(makeMime("trainer@markgraefler-volleys.de")),
        } as never,
      });
      for (const item of [
        { id: "t1", isTrainer: true, privateEmail: "fail1@example.com" },
        { id: "t2", isTrainer: true, privateEmail: "fail2@example.com" },
      ] as Array<{ id: string; isTrainer?: boolean; privateEmail?: string }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }
      sesMock.on(SendEmailCommand).rejects(new Error("Domain contains control or whitespace"));

      await expect(
        handler(makeEvent("emails/trainer-all-fail.eml"), mockLambdaContext as never),
      ).rejects.toThrow(
        "All forwards failed: fail1@example.com: Domain contains control or whitespace",
      );
    });

    test("info@ forwards to all trainers with a privateEmail", async () => {
      s3Mock.on(GetObjectCommand).resolves({
        Body: {
          transformToString: vi.fn().mockResolvedValue(makeMime("info@markgraefler-volleys.de")),
        } as never,
      });
      for (const item of [
        { id: "t1", isTrainer: true, privateEmail: "trainer@example.com" },
        { id: "t2", isTrainer: true, privateEmail: "trainer2@example.com" },
        { id: "t3", isTrainer: true, privateEmail: undefined }, // excluded
      ] as Array<{ id: string; isTrainer?: boolean; privateEmail?: string }>) {
        seedMember({ slug: item.id, isTrainer: true, privateEmail: item.privateEmail });
      }

      const result = await handler(makeEvent("emails/info-group.eml"), mockLambdaContext as never);

      const sesCalls = getForwardCalls();
      expect(sesCalls).toHaveLength(2);
      const destinations = sesCalls.map((c) => c.args[0].input.Destination!.ToAddresses![0]);
      expect(destinations).toContain("trainer@example.com");
      expect(destinations).toContain("trainer2@example.com");
      expect(result).toMatchObject({ statusCode: 200, body: "forwarded: 2" });
    });
  });
});
