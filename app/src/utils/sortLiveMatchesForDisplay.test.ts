import { describe, expect, it } from "vite-plus/test";
import type { LiveMatch } from "@/lambda/sams/types";
import {
  compareLiveMatchesForDisplay,
  sortLiveMatchesForDisplay,
} from "./sortLiveMatchesForDisplay";

const makeMatch = (args: {
  matchUuid: string;
  finished: boolean;
  startTimeMs?: number;
}): LiveMatch => ({
  matchUuid: args.matchUuid,
  team1Uuid: "t1",
  team2Uuid: "t2",
  team1Name: "Team 1",
  team2Name: "Team 2",
  ...(args.startTimeMs !== undefined ? { startTimeMs: args.startTimeMs } : {}),
  state: {
    started: true,
    finished: args.finished,
    setPoints: { team1: 0, team2: 0 },
    matchSets: [],
  },
});

describe("compareLiveMatchesForDisplay", () => {
  it("orders ongoing matches before finished ones", () => {
    const ongoing = makeMatch({ matchUuid: "b", finished: false, startTimeMs: 2000 });
    const finished = makeMatch({ matchUuid: "a", finished: true, startTimeMs: 1000 });
    expect(compareLiveMatchesForDisplay(ongoing, finished)).toBeLessThan(0);
    expect(compareLiveMatchesForDisplay(finished, ongoing)).toBeGreaterThan(0);
  });

  it("sorts by start time within the same status group", () => {
    const earlier = makeMatch({ matchUuid: "z", finished: false, startTimeMs: 1000 });
    const later = makeMatch({ matchUuid: "a", finished: false, startTimeMs: 5000 });
    expect(compareLiveMatchesForDisplay(earlier, later)).toBeLessThan(0);
  });

  it("uses matchUuid as a stable tie-breaker when start times match", () => {
    const matchA = makeMatch({ matchUuid: "a-match", finished: true, startTimeMs: 1000 });
    const matchB = makeMatch({ matchUuid: "b-match", finished: true, startTimeMs: 1000 });
    expect(compareLiveMatchesForDisplay(matchA, matchB)).toBeLessThan(0);
  });

  it("sorts matches without start time after those with start time within the same group", () => {
    const withStart = makeMatch({ matchUuid: "z", finished: false, startTimeMs: 9000 });
    const withoutStart = makeMatch({ matchUuid: "a", finished: false });
    expect(compareLiveMatchesForDisplay(withStart, withoutStart)).toBeLessThan(0);
    expect(compareLiveMatchesForDisplay(withoutStart, withStart)).toBeGreaterThan(0);
  });
});

describe("sortLiveMatchesForDisplay", () => {
  it("returns a new sorted array without mutating the input", () => {
    const input = [
      makeMatch({ matchUuid: "finished-early", finished: true, startTimeMs: 1000 }),
      makeMatch({ matchUuid: "ongoing-late", finished: false, startTimeMs: 3000 }),
      makeMatch({ matchUuid: "ongoing-early", finished: false, startTimeMs: 2000 }),
      makeMatch({ matchUuid: "finished-late", finished: true, startTimeMs: 4000 }),
    ];
    const sorted = sortLiveMatchesForDisplay(input);
    expect(sorted).not.toBe(input);
    expect(input.map((m) => m.matchUuid)).toEqual([
      "finished-early",
      "ongoing-late",
      "ongoing-early",
      "finished-late",
    ]);
    expect(sorted.map((m) => m.matchUuid)).toEqual([
      "ongoing-early",
      "ongoing-late",
      "finished-early",
      "finished-late",
    ]);
  });
});
