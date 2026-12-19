import { describe, expect, it, vi } from "vite-plus/test";
import {
  dedupeSamsMatchesByUuid,
  expandSamsTeamUuidFilter,
  getOwnedSamsSportsclubUuids,
  getOwnedSamsTeamUuids,
  isHighlightedSamsTeamWin,
  pickSyncedSeasonUuid,
  resolveConfiguredSamsSportsclubUuids,
  resolveSamsMatchSeriesLabel,
  resolveSyncedSeasonUuidFromTeams,
  shouldResolveDefaultSamsSportsclubs,
} from "./sams";

describe("resolveConfiguredSamsSportsclubUuids", () => {
  it("returns the configured club UUIDs in a stable order", () => {
    const result = resolveConfiguredSamsSportsclubUuids([
      { nameSlug: "markgraefler-volleys", sportsclubUuid: "club-b" },
      { nameSlug: "markgraefler-volleys", sportsclubUuid: "club-a" },
      { nameSlug: "other-club", sportsclubUuid: "club-c" },
      { nameSlug: "markgraefler-volleys", sportsclubUuid: "club-a" },
    ]);

    expect(result).toEqual(["club-a", "club-b"]);
  });
});

describe("shouldResolveDefaultSamsSportsclubs", () => {
  it("uses configured defaults unless an explicit sportsclub filter is set", () => {
    expect(shouldResolveDefaultSamsSportsclubs({})).toBe(true);
    expect(shouldResolveDefaultSamsSportsclubs({ team: "team-a" })).toBe(true);
    expect(shouldResolveDefaultSamsSportsclubs({ league: "league-a" })).toBe(true);
    expect(shouldResolveDefaultSamsSportsclubs({ sportsclub: "club-a" })).toBe(false);
  });
});

describe("owned SAMS UUID helpers", () => {
  it("derives team and sportsclub ownership sets from UUIDs", () => {
    const teams = [
      { uuid: "team-1", sportsclubUuid: "club-a" },
      { uuid: "team-2", sportsclubUuid: "club-b" },
      { uuid: "team-3", sportsclubUuid: "club-a" },
    ];

    expect([...getOwnedSamsTeamUuids(teams)]).toEqual(["team-1", "team-2", "team-3"]);
    expect([...getOwnedSamsSportsclubUuids(teams)]).toEqual(["club-a", "club-b"]);
  });

  it("includes seasonal cup alias UUIDs in owned team set", () => {
    const teams = [
      {
        uuid: "league-team",
        sportsclubUuid: "club-a",
        aliases: [
          { uuid: "cup-alias-1", seasonUuid: "season-a" },
          { uuid: "cup-alias-2", seasonUuid: "season-a", competitionUuid: "comp-1" },
        ],
      },
      { uuid: "league-team-2", sportsclubUuid: "club-a" },
    ];

    expect([...getOwnedSamsTeamUuids(teams)].sort()).toEqual([
      "cup-alias-1",
      "cup-alias-2",
      "league-team",
      "league-team-2",
    ]);
  });
});

describe("expandSamsTeamUuidFilter", () => {
  const teams = [
    {
      uuid: "league-team",
      aliases: [
        { uuid: "cup-alias", seasonUuid: "season-a" },
        { uuid: "cup-alias-2", seasonUuid: "season-a" },
      ],
    },
  ];

  it("expands a parent UUID to include aliases", () => {
    expect([...expandSamsTeamUuidFilter("league-team", teams)].sort()).toEqual([
      "cup-alias",
      "cup-alias-2",
      "league-team",
    ]);
  });

  it("expands an alias UUID to include the parent and sibling aliases", () => {
    expect([...expandSamsTeamUuidFilter("cup-alias", teams)].sort()).toEqual([
      "cup-alias",
      "cup-alias-2",
      "league-team",
    ]);
  });

  it("keeps an unknown UUID as a single-element set", () => {
    expect([...expandSamsTeamUuidFilter("unknown", teams)]).toEqual(["unknown"]);
  });
});

describe("isHighlightedSamsTeamWin", () => {
  const teams = [
    {
      uuid: "league-team",
      aliases: [{ uuid: "cup-alias", seasonUuid: "season-a" }],
    },
  ];
  const ownedTeamUuids = getOwnedSamsTeamUuids(teams);

  it("matches owned alias winners when no highlight team is set", () => {
    expect(
      isHighlightedSamsTeamWin("cup-alias", {
        ownedTeamUuids,
        teams,
      }),
    ).toBe(true);
  });

  it("matches highlight team aliases for win highlighting", () => {
    expect(
      isHighlightedSamsTeamWin("cup-alias", {
        highlightTeamUuid: "league-team",
        ownedTeamUuids,
        teams,
      }),
    ).toBe(true);
  });

  it("rejects non-owned winners", () => {
    expect(
      isHighlightedSamsTeamWin("opponent", {
        ownedTeamUuids,
        teams,
      }),
    ).toBe(false);
  });
});

describe("resolveSamsMatchSeriesLabel", () => {
  it("prefers competitionName over leagueName", () => {
    expect(
      resolveSamsMatchSeriesLabel({
        competitionName: "Verbandspokal Herren",
        leagueName: "Bezirksliga",
      }),
    ).toBe("Verbandspokal Herren");
  });

  it("falls back to leagueName when competitionName is absent", () => {
    expect(resolveSamsMatchSeriesLabel({ leagueName: "Bezirksliga" })).toBe("Bezirksliga");
  });

  it("returns undefined when neither label is present", () => {
    expect(resolveSamsMatchSeriesLabel({})).toBeUndefined();
  });
});

describe("dedupeSamsMatchesByUuid", () => {
  it("keeps the first occurrence of each UUID and preserves UUID-less entries", () => {
    const result = dedupeSamsMatchesByUuid([
      { uuid: "match-1", label: "first" },
      { uuid: "match-1", label: "duplicate" },
      { uuid: undefined, label: "no-uuid-a" },
      { uuid: undefined, label: "no-uuid-b" },
      { uuid: "match-2", label: "second" },
    ]);

    expect(result).toEqual([
      { uuid: "match-1", label: "first" },
      { uuid: undefined, label: "no-uuid-a" },
      { uuid: undefined, label: "no-uuid-b" },
      { uuid: "match-2", label: "second" },
    ]);
  });
});

describe("resolveSyncedSeasonUuidFromTeams", () => {
  it("returns the unanimous season UUID when all teams agree", () => {
    expect(
      resolveSyncedSeasonUuidFromTeams([
        { seasonUuid: "season-a", updatedAt: "2026-01-01T00:00:00.000Z" },
        { seasonUuid: "season-a", updatedAt: "2026-01-02T00:00:00.000Z" },
      ]),
    ).toBe("season-a");
  });

  it("prefers the season with the newest team sync even when stale rows outnumber it", () => {
    expect(
      resolveSyncedSeasonUuidFromTeams([
        {
          seasonUuid: "season-legacy",
          updatedAt: "2025-08-01T00:00:00.000Z",
        },
        {
          seasonUuid: "season-legacy",
          updatedAt: "2025-08-02T00:00:00.000Z",
        },
        {
          seasonUuid: "season-legacy",
          updatedAt: "2025-08-03T00:00:00.000Z",
        },
        {
          seasonUuid: "season-current",
          updatedAt: "2026-09-15T00:00:00.000Z",
        },
      ]),
    ).toBe("season-current");
  });

  it("prefers an explicit current season when configured teams exist for it", () => {
    expect(
      resolveSyncedSeasonUuidFromTeams(
        [
          { seasonUuid: "season-legacy", updatedAt: "2026-10-01T00:00:00.000Z" },
          { seasonUuid: "season-current", updatedAt: "2026-09-01T00:00:00.000Z" },
        ],
        { currentSeasonUuid: "season-current" },
      ),
    ).toBe("season-current");
  });

  it("calls onDisagreement when multiple seasons are present", () => {
    const onDisagreement = vi.fn();
    resolveSyncedSeasonUuidFromTeams(
      [
        { seasonUuid: "season-a", updatedAt: "2026-01-01T00:00:00.000Z" },
        { seasonUuid: "season-b", updatedAt: "2026-02-01T00:00:00.000Z" },
      ],
      { onDisagreement },
    );
    expect(onDisagreement).toHaveBeenCalledWith(["season-a", "season-b"]);
  });

  it("returns undefined when no team has a season UUID", () => {
    expect(resolveSyncedSeasonUuidFromTeams([{}, { seasonUuid: null }])).toBeUndefined();
  });
});

describe("pickSyncedSeasonUuid", () => {
  it("scopes configured clubs before choosing the newest synced season", () => {
    const seasonUuid = pickSyncedSeasonUuid(
      [
        {
          sportsclubUuid: "club-mv",
          seasonUuid: "season-legacy",
          updatedAt: "2025-08-01T00:00:00.000Z",
        },
        {
          sportsclubUuid: "club-mv",
          seasonUuid: "season-current",
          updatedAt: "2026-09-01T00:00:00.000Z",
        },
        {
          sportsclubUuid: "club-other",
          seasonUuid: "season-other",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      ["club-mv"],
    );

    expect(seasonUuid).toBe("season-current");
  });
});
