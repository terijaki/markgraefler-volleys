import { describe, expect, it } from "vite-plus/test";
import { resolveTeamRankingSection } from "./team-page-ranking";

const sampleRanking = {
  leagueUuid: "league-a",
  timestamp: "2026-01-01T12:00:00.000Z",
  teams: [],
};

describe("resolveTeamRankingSection", () => {
  it("hides the block without a league", () => {
    expect(resolveTeamRankingSection({ leagueUuid: undefined, rankingsLoadFailed: false })).toBe(
      "hidden",
    );
  });

  it("shows unavailable when the projection is empty or missing", () => {
    expect(
      resolveTeamRankingSection({
        leagueUuid: "league-a",
        rankingsLoadFailed: false,
        ranking: undefined,
      }),
    ).toBe("unavailable");
  });

  it("shows the table when ranking data exists", () => {
    expect(
      resolveTeamRankingSection({
        leagueUuid: "league-a",
        rankingsLoadFailed: false,
        ranking: sampleRanking,
      }),
    ).toBe("table");
  });

  it("shows unavailable when the loader reported a failure", () => {
    expect(
      resolveTeamRankingSection({
        leagueUuid: "league-a",
        rankingsLoadFailed: true,
        ranking: sampleRanking,
      }),
    ).toBe("unavailable");
  });
});
