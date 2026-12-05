import type { LiveMatch } from "@/lambda/sams/types";

function compareOptionalStartTimeMs(a: number | undefined, b: number | undefined): number {
  const aPresent = a !== undefined;
  const bPresent = b !== undefined;
  if (aPresent !== bPresent) {
    return aPresent ? -1 : 1;
  }
  if (!aPresent || !bPresent || a === b) {
    return 0;
  }
  return a - b;
}

/** Ongoing (started, not finished) first, then finished; within each group by start time, then match UUID. */
export function compareLiveMatchesForDisplay(a: LiveMatch, b: LiveMatch): number {
  const aOngoing = !a.state.finished;
  const bOngoing = !b.state.finished;
  if (aOngoing !== bOngoing) {
    return aOngoing ? -1 : 1;
  }

  const startTimeOrder = compareOptionalStartTimeMs(a.startTimeMs, b.startTimeMs);
  if (startTimeOrder !== 0) {
    return startTimeOrder;
  }

  return a.matchUuid.localeCompare(b.matchUuid);
}

export function sortLiveMatchesForDisplay(matches: LiveMatch[]): LiveMatch[] {
  return [...matches].sort(compareLiveMatchesForDisplay);
}
