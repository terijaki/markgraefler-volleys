import type { LiveTickerResponse } from "@/lambda/sams/types";
import { buildHomeLiveTickerMatches } from "@webapp/lib/live-ticker-data";
import { useLiveTicker, useSamsTeams, type SamsTeamsQueryData } from "./dataQueries";

type HomeLiveTickerSeed = {
  initialTicker?: LiveTickerResponse;
  initialSamsTeams?: SamsTeamsQueryData;
  initialDataUpdatedAt: number;
};

export function useHomeLiveTickerData(seed?: HomeLiveTickerSeed) {
  const liveTickerOptions = seed?.initialTicker
    ? {
        initialData: seed.initialTicker,
        initialDataUpdatedAt: seed.initialDataUpdatedAt,
      }
    : undefined;
  const samsTeamsOptions = seed?.initialSamsTeams
    ? {
        initialData: seed.initialSamsTeams,
        initialDataUpdatedAt: seed.initialDataUpdatedAt,
      }
    : undefined;

  const { data: tickerData } = useLiveTicker(liveTickerOptions);
  const { data: samsTeamsData } = useSamsTeams(samsTeamsOptions);
  const liveMatches = tickerData?.liveMatches ?? [];
  const teams = samsTeamsData?.teams ?? [];

  return buildHomeLiveTickerMatches(liveMatches, teams);
}
