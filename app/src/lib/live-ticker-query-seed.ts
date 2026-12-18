import type { QueryClient } from "@tanstack/react-query";
import type { LiveTickerResponse } from "@/lambda/sams/types";
import type { SamsTeamsQueryData } from "@webapp/hooks/dataQueries";

/** Prime shared live-ticker queries before layout Header and /live both subscribe. */
export function seedLiveTickerQueries(
  queryClient: QueryClient,
  args: {
    ticker?: LiveTickerResponse;
    samsTeams: SamsTeamsQueryData;
    updatedAt: number;
  },
) {
  queryClient.setQueryData(["samsTeams"], args.samsTeams);
  if (args.ticker) {
    queryClient.setQueryData(["samsLiveTicker"], args.ticker);
  }
}
