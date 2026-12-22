import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";

vi.hoisted(() => {
  process.env.SOCIAL_TABLE_NAME = "test-social";
  process.env.BEHOLD_FEED_URL = "https://feeds.behold.so/test";
});

void vi.mock("../utils/sentry", () => ({
  Sentry: {
    addBreadcrumb: vi.fn(),
    captureException: vi.fn(),
    setMeasurement: vi.fn(),
    wrapHandler: (fn: unknown) => fn,
  },
}));

void vi.mock("@/lib/db/social-feed-store", () => ({
  writeBeholdFeed: vi.fn(),
}));

import { Sentry } from "../utils/sentry";
import { handler } from "./behold-sync";

describe("behold-sync handler", () => {
  beforeEach(() => {
    process.env.SOCIAL_TABLE_NAME = "test-social";
    process.env.BEHOLD_FEED_URL = "https://feeds.behold.so/test";
    vi.mocked(Sentry.captureException).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports non-OK Behold HTTP responses to Sentry once", async () => {
    const invoke = handler as (
      event: unknown,
      context: unknown,
    ) => Promise<{ statusCode: number; body: string }>;
    await invoke({}, {});

    expect(Sentry.captureException).toHaveBeenCalledOnce();
    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ extra: { status: 503 } }),
    );
  });
});
