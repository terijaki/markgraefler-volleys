import { describe, expect, it } from "vite-plus/test";
import { LIVE_TICKER_REFETCH_MS, liveTickerQueryOptions } from "./dataQueries";

describe("liveTickerQueryOptions", () => {
  it("polls every ten seconds for live updates", () => {
    const options = liveTickerQueryOptions();
    expect(options.refetchInterval).toBe(LIVE_TICKER_REFETCH_MS);
    expect(LIVE_TICKER_REFETCH_MS).toBe(10_000);
  });

  it("accepts SSR seed data while keeping the poll interval", () => {
    const seededAt = 1_700_000_000_000;
    const options = liveTickerQueryOptions({
      initialData: { liveMatches: [], timestamp: "2026-01-01T12:00:00.000Z" },
      initialDataUpdatedAt: seededAt,
    });
    expect(options.refetchInterval).toBe(10_000);
    expect(options.initialDataUpdatedAt).toBe(seededAt);
  });
});
