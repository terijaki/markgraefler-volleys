import { MantineProvider } from "@mantine/core";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { renderToStaticMarkup } from "react-dom/server";
import type { LeagueMatch } from "@/lambda/sams/types";
import { theme } from "@webapp/lib/theme";
import Matches from "./Matches";

vi.mock("../hooks/dataQueries", () => ({
  useSamsTeams: () => ({
    data: {
      teams: [
        {
          uuid: "league-team",
          leagueUuid: "league-1",
          leagueName: "Bezirksliga",
          aliases: [{ uuid: "cup-alias", seasonUuid: "season-1" }],
        },
      ],
    },
  }),
}));

function makeMatch(overrides: Partial<LeagueMatch> = {}): LeagueMatch {
  return {
    uuid: "match-1",
    date: "2026-10-15",
    time: "19:00",
    host: "cup-alias",
    competitionName: "Verbandspokal Herren",
    series: "competition",
    results: {
      winner: "cup-alias",
      setPoints: "3:1",
      sets: [{ number: 1, ballPoints: "25:20" }],
    },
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

function renderMatches(ui: ReactNode) {
  return renderToStaticMarkup(<MantineProvider theme={theme}>{ui}</MantineProvider>);
}

describe("Matches", () => {
  it("bolds cup alias sides, highlights wins, and shows competitionName", () => {
    const html = renderMatches(
      <Matches matches={[makeMatch()]} type="past" ownedTeamUuids={["league-team", "cup-alias"]} />,
    );

    expect(html).toContain("Verbandspokal Herren");
    expect(html).toContain('data-team1-uuid="cup-alias"');
    expect(html).toContain('data-team1-name="Markgräfler Volleys 1"');
    expect(html).toMatch(/font-weight:\s*(bold|700)/i);
    expect(html).toContain("color:var(--mantine-color-mvPurple-text)");
    expect(html).toContain('fill="var(--mantine-color-mvPurple-3)"');
  });

  it("does not highlight losses for owned cup aliases", () => {
    const html = renderMatches(
      <Matches
        matches={[
          makeMatch({
            results: {
              winner: "opponent",
              setPoints: "1:3",
            },
          }),
        ]}
        type="past"
        ownedTeamUuids={["league-team", "cup-alias"]}
      />,
    );

    expect(html).toContain("color:var(--mantine-color-mvAmber-text)");
    expect(html).toContain('fill="var(--mantine-color-mvAmber-3)"');
    expect(html).not.toContain("color:var(--mantine-color-mvPurple-text)");
    expect(html).not.toContain('fill="var(--mantine-color-mvPurple-3)"');
  });
});
