import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import dayjs from "dayjs";
import type { SamsProjectionMatchInput } from "@/lib/db/schemas";
import { handleGetSamsMatches, handleLoadMatchesIndexRouteData } from "./sams.server";

const mockGetAllSamsTeams = vi.fn();
const mockGetSamsClubByNameSlug = vi.fn();
const mockListMatchesForSportsclubs = vi.fn();

vi.mock("../queries", () => ({
  getAllSamsTeams: () => mockGetAllSamsTeams(),
  getSamsClubByNameSlug: (slug: string) => mockGetSamsClubByNameSlug(slug),
}));

vi.mock("@/lib/db/repositories", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db/repositories")>();
  return {
    ...actual,
    samsScheduleProjectionRepository: {
      listMatchesForSportsclubs: (...args: unknown[]) => mockListMatchesForSportsclubs(...args),
      listMatchesForTeam: vi.fn(async () => []),
    },
  };
});

const futureUndecided: SamsProjectionMatchInput = {
  uuid: "match-future",
  date: dayjs().add(14, "day").format("YYYY-MM-DD"),
  leagueUuid: "league-1",
  host: "team-1",
  _embedded: {
    team1: { uuid: "team-1", name: "Home", sportsclubUuid: "club-mv" },
    team2: { uuid: "team-2", name: "Guest", sportsclubUuid: "club-other" },
  },
};

const pastUndecided: SamsProjectionMatchInput = {
  uuid: "match-past-undecided",
  date: dayjs().subtract(30, "day").format("YYYY-MM-DD"),
  leagueUuid: "league-1",
  host: "team-1",
  _embedded: {
    team1: { uuid: "team-1", name: "Home", sportsclubUuid: "club-mv" },
    team2: { uuid: "team-2", name: "Guest", sportsclubUuid: "club-other" },
  },
};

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
});

describe("handleLoadMatchesIndexRouteData", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("loads the schedule for the most recently synced season when stale teams outnumber current", async () => {
    mockGetAllSamsTeams.mockResolvedValue({
      items: [
        {
          uuid: "team-legacy-1",
          sportsclubUuid: "club-mv",
          seasonUuid: "season-legacy",
          updatedAt: "2025-08-01T00:00:00.000Z",
        },
        {
          uuid: "team-legacy-2",
          sportsclubUuid: "club-mv",
          seasonUuid: "season-legacy",
          updatedAt: "2025-08-02T00:00:00.000Z",
        },
        {
          uuid: "team-legacy-3",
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
    mockListMatchesForSportsclubs.mockImplementation(
      async (_uuids: string[], seasonUuid?: string) => {
        if (seasonUuid === "season-current") {
          return [futureUndecided];
        }
        return [];
      },
    );

    const result = await handleLoadMatchesIndexRouteData();

    expect(mockListMatchesForSportsclubs).toHaveBeenCalledWith(["club-mv"], "season-current");
    expect(result.matches?.matches).toHaveLength(1);
    expect(result.matches?.matches[0]?.uuid).toBe("match-future");
  });
});
