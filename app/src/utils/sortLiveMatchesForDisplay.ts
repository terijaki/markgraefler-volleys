import type { LiveMatch } from "@/lambda/sams/types";

/** Ongoing (started, not finished) first, then finished; within each group by start time, then match UUID. */
export function compareLiveMatchesForDisplay(a: LiveMatch, b: LiveMatch): number {
  const aOngoing = !a.state.finished;
  const bOngoing = !b.state.finished;
  if (aOngoing !== bOngoing) {
    return aOngoing ? -1 : 1;
  }

  if (a.startTimeMs !== b.startTimeMs) {
    return a.startTimeMs - b.startTimeMs;
  }

  return a.matchUuid.localeCompare(b.matchUuid);
}

export function sortLiveMatchesForDisplay(matches: LiveMatch[]): LiveMatch[] {
  return [...matches].sort(compareLiveMatchesForDisplay);
}
