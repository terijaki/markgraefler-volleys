import { buildHomeLiveTickerMatches } from "@webapp/lib/live-ticker-data";
import { useLiveTicker, useSamsTeams } from "./dataQueries";

export function useHomeLiveTickerData() {
  const { data: tickerData } = useLiveTicker();
  const { data: samsTeamsData } = useSamsTeams();
  const liveMatches = tickerData?.liveMatches ?? [];
  const teams = samsTeamsData?.teams ?? [];

  return buildHomeLiveTickerMatches(liveMatches, teams);
}
