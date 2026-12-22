import { afterEach, describe, expect, it, vi } from "bun:test";
import dayjs from "dayjs";
import type { SamsProjectionMatchInput } from "@/lib/db/schemas";
import { handleGetSamsMatches, handleLoadMatchesIndexRouteData } from "./sams.server";

const mockGetAllSamsTeams = vi.fn();
const mockGetSamsClubByNameSlug = vi.fn();
const mockListMatchesForSportsclubs = vi.fn();
const mockListMatchesForTeam = vi.fn();
const mockHandleListTeams = vi.fn();

void vi.mock("../queries", () => ({
  getAllSamsTeams: () => mockGetAllSamsTeams(),
  getSamsClubByNameSlug: (slug: string) => mockGetSamsClubByNameSlug(slug),
}));

void vi.mock("@webapp/content", () => ({
  getPublicTeams: () => mockHandleListTeams(),
}));

void vi.mock("@/lib/db/repositories", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/repositories")>();
  return {
    ...actual,
    samsScheduleProjectionRepository: {
      listMatchesForSportsclubs: (...args: unknown[]) => mockListMatchesForSportsclubs(...args),
      listMatchesForTeam: (...args: unknown[]) => mockListMatchesForTeam(...args),
    },
  };
});

const futureUndecided: SamsProjectionMatchInput = {
  uuid: "match-future",
  date: dayjs().add(14, "day").format("YYYY-MM-DD"),
  leagueUuid: "league-1",
  host: "team-current",
  _embedded: {
    team1: { uuid: "team-current", name: "Home", sportsclubUuid: "club-mv" },
    team2: { uuid: "team-2", name: "Guest", sportsclubUuid: "club-other" },
  },
};

const pastUndecided: SamsProjectionMatchInput = {
  uuid: "match-past-undecided",
  date: dayjs().subtract(30, "day").format("YYYY-MM-DD"),
  leagueUuid: "league-1",
  host: "team-current",
  _embedded: {
    team1: { uuid: "team-current", name: "Home", sportsclubUuid: "club-mv" },
    team2: { uuid: "team-2", name: "Guest", sportsclubUuid: "club-other" },
  },
};

function mockDefaultTeamsAndClubs() {
  mockGetAllSamsTeams.mockResolvedValue({
    items: [
      {
        uuid: "team-current",
        sportsclubUuid: "club-mv",
        seasonUuid: "season-current",
        updatedAt: "2026-09-15T00:00:00.000Z",
      },
    ],
  });
  mockGetSamsClubByNameSlug.mockResolvedValue({
    sportsclubUuid: "club-mv",
    nameSlug: "markgraefler-volleys",
  });
  mockHandleListTeams.mockReturnValue({
    items: [{ id: "cms-1", sbvvTeamId: "team-current", slug: "herren1", name: "Herren 1" }],
  });
}

describe("handleGetSamsMatches future range", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("excludes past-dated undecided fixtures from the future list", async () => {
    mockGetSamsClubByNameSlug.mockResolvedValue({
      sportsclubUuid: "club-mv",
      nameSlug: "markgraefler-volleys",
    });
    mockListMatchesForSportsclubs.mockResolvedValue([pastUndecided, futureUndecided]);

    const response = await handleGetSamsMatches({
      sportsclub: "club-mv",
      season: "season-current",
      range: "future",
    });

    expect(response.matches).toHaveLength(1);
    expect(response.matches[0]?.uuid).toBe("match-future");
  });

  it("falls back to CMS-linked team schedules when the club projection is empty", async () => {
    mockDefaultTeamsAndClubs();
    mockListMatchesForSportsclubs.mockResolvedValue([]);
    mockListMatchesForTeam.mockResolvedValue([pastUndecided, futureUndecided]);

    const response = await handleGetSamsMatches({
      range: "future",
      season: "season-current",
    });

    expect(mockListMatchesForSportsclubs).toHaveBeenCalled();
    expect(mockListMatchesForTeam).toHaveBeenCalledWith("team-current", "season-current");
    expect(response.matches).toHaveLength(1);
    expect(response.matches[0]?.uuid).toBe("match-future");
  });
});

describe("handleLoadMatchesIndexRouteData", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("loads future matches from each CMS-linked SAMS team and its season (not the club row)", async () => {
    mockDefaultTeamsAndClubs();
    mockListMatchesForTeam.mockResolvedValue([pastUndecided, futureUndecided]);

    const result = await handleLoadMatchesIndexRouteData();

    expect(mockListMatchesForSportsclubs).not.toHaveBeenCalled();
    expect(mockListMatchesForTeam).toHaveBeenCalledWith("team-current", "season-current");
    expect(result.matches?.matches).toHaveLength(1);
    expect(result.matches?.matches[0]?.uuid).toBe("match-future");
  });

  it("loads when stale rows exist but the CMS team still points at the current season", async () => {
    mockGetAllSamsTeams.mockResolvedValue({
      items: [
        {
          uuid: "team-legacy-1",
          sportsclubUuid: "club-mv",
          seasonUuid: "season-legacy",
          updatedAt: "2025-08-03T00:00:00.000Z",
        },
        {
          uuid: "team-current",
          sportsclubUuid: "club-mv",
          seasonUuid: "season-current",
          updatedAt: "2026-09-15T00:00:00.000Z",
        },
      ],
    });
    mockGetSamsClubByNameSlug.mockResolvedValue({
      sportsclubUuid: "club-mv",
      nameSlug: "markgraefler-volleys",
    });
    mockHandleListTeams.mockReturnValue({
      items: [{ id: "cms-1", sbvvTeamId: "team-current", slug: "herren1", name: "Herren 1" }],
    });
    mockListMatchesForTeam.mockResolvedValue([futureUndecided]);

    const result = await handleLoadMatchesIndexRouteData();

    expect(mockListMatchesForTeam).toHaveBeenCalledWith("team-current", "season-current");
    expect(result.matches?.matches).toHaveLength(1);
  });

  it("expands seasonal cup aliases when loading CMS-linked team schedules", async () => {
    mockGetAllSamsTeams.mockResolvedValue({
      items: [
        {
          uuid: "team-current",
          sportsclubUuid: "club-mv",
          seasonUuid: "season-current",
          updatedAt: "2026-09-15T00:00:00.000Z",
          aliases: [{ uuid: "cup-alias", seasonUuid: "season-current" }],
        },
      ],
    });
    mockGetSamsClubByNameSlug.mockResolvedValue({
      sportsclubUuid: "club-mv",
      nameSlug: "markgraefler-volleys",
    });
    mockHandleListTeams.mockReturnValue({
      items: [{ id: "cms-1", sbvvTeamId: "team-current", slug: "herren1", name: "Herren 1" }],
    });

    const cupMatch: SamsProjectionMatchInput = {
      uuid: "match-cup",
      date: dayjs().add(7, "day").format("YYYY-MM-DD"),
      competitionName: "Verbandspokal Herren",
      series: "competition",
      host: "cup-alias",
      _embedded: {
        team1: { uuid: "cup-alias", name: "Home Cup", sportsclubUuid: "club-mv" },
        team2: { uuid: "team-2", name: "Guest", sportsclubUuid: "club-other" },
      },
    };
    mockListMatchesForTeam.mockImplementation(async (teamUuid: string) => {
      if (teamUuid === "cup-alias") return [cupMatch];
      if (teamUuid === "team-current") return [futureUndecided];
      return [];
    });

    const result = await handleLoadMatchesIndexRouteData();

    expect(mockListMatchesForTeam).toHaveBeenCalledWith("team-current", "season-current");
    expect(mockListMatchesForTeam).toHaveBeenCalledWith("cup-alias", "season-current");
    expect(result.matches?.matches.map((match) => match.uuid).sort()).toEqual([
      "match-cup",
      "match-future",
    ]);
  });
});
