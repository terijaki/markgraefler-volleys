import type { LiveMatch } from "@/lambda/sams/types";
import { getOwnedSamsTeamUuids, type TeamLike } from "@/utils/sams";
import { toLiveTickerDisplayMatches } from "@webapp/utils/liveTicker";
import { sortLiveMatchesForDisplay } from "@webapp/utils/sortLiveMatchesForDisplay";

export function buildHomeLiveTickerMatches(liveMatches: LiveMatch[], teams: readonly TeamLike[]) {
  const ourTeamUuids = getOwnedSamsTeamUuids(teams);
  const ourMatches = toLiveTickerDisplayMatches({
    liveMatches: sortLiveMatchesForDisplay(liveMatches),
    ourTeamUuids,
  });
  const hasMatchesToday = ourMatches.length > 0;
  const hasOpenMatches = ourMatches.some((match) => !match.isFinished);

  return { ourMatches, hasMatchesToday, hasOpenMatches };
}
