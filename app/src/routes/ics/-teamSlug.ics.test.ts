import { describe, expect, it } from "vite-plus/test";
import type { LeagueMatch } from "@/lambda/sams/types";
import { convertMatchToIcs } from "./$teamSlug";

function makeMatch(overrides: Partial<LeagueMatch> = {}): LeagueMatch {
  return {
    uuid: "match-cup",
    date: "2026-10-15",
    time: "19:00",
    host: "cup-alias",
    competitionName: "Verbandspokal Herren",
    series: "competition",
    _embedded: {
      team1: {
        uuid: "cup-alias",
        name: "Markgräfler Volleys 1",
        sportsclubUuid: "club-mv",
      },
      team2: {
        uuid: "opponent",
        name: "Gegner Pokal",
        sportsclubUuid: "club-opp",
      },
    },
    ...overrides,
  };
}

describe("convertMatchToIcs", () => {
  it("uses competitionName in summary and description for cup matches", () => {
    const event = convertMatchToIcs(
      makeMatch(),
      "Bezirksliga",
      new Date("2026-01-01T00:00:00.000Z"),
    );
    expect(event).not.toBeNull();
    expect(event?.summary).toBe("Markgräfler Volleys 1 vs Gegner Pokal (Verbandspokal Herren)");
    expect(event?.description).toContain("Verbandspokal Herren");
    expect(event?.description).not.toContain("Bezirksliga");
  });

  it("falls back to the team league name when competitionName is absent", () => {
    const event = convertMatchToIcs(
      makeMatch({ competitionName: undefined, series: "league", leagueUuid: "league-1" }),
      "Bezirksliga",
      new Date("2026-01-01T00:00:00.000Z"),
    );
    expect(event?.summary).toBe("Markgräfler Volleys 1 vs Gegner Pokal (Bezirksliga)");
    expect(event?.description).toContain("Bezirksliga");
  });
});
