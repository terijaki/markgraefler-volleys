import { describe, expect, it } from "vite-plus/test";
import { QueryClient } from "@tanstack/react-query";
import { seedLiveTickerQueries } from "./live-ticker-query-seed";

describe("seedLiveTickerQueries", () => {
  it("writes ticker and teams into the shared query cache", () => {
    const queryClient = new QueryClient();
    const ticker = {
      liveMatches: [],
      timestamp: "2026-01-01T12:00:00.000Z",
    };
    const samsTeams = { teams: [], items: [], lastEvaluatedKey: undefined };

    seedLiveTickerQueries(queryClient, {
      ticker,
      samsTeams,
      updatedAt: 1_700_000_000_000,
    });

    expect(queryClient.getQueryData(["samsLiveTicker"])).toEqual(ticker);
    expect(queryClient.getQueryData(["samsTeams"])).toEqual(samsTeams);
  });
});
