import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { parseSamsEventFromSqsBody, SamsEventType } from "sams-provider-events";
import type { SamsRepositories } from "@/lib/db/repositories/create-sams-repositories";
import {
  buildMockSamsProviderSqsBody,
  SEED_MV_CLUB,
  SEED_MV_TEAMS,
  SEED_SEASON,
  samsProviderEventFixtures,
} from "@/fixtures/sams-provider-events";

vi.mock("./club-logo-upload", () => ({
  uploadClubLogoToS3: vi.fn().mockResolvedValue(undefined),
}));

import { uploadClubLogoToS3 } from "./club-logo-upload";
import { processSamsProviderEvent, processSamsProviderSqsBody } from "./sams-provider-events";

function createMockRepos(): SamsRepositories {
  return {
    clubs: {
      getById: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue(undefined),
      queryByNameSlugPrefix: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(undefined),
      listAll: vi.fn().mockResolvedValue([]),
      getByNameSlug: vi.fn().mockResolvedValue(null),
      upsertMany: vi.fn().mockResolvedValue(undefined),
    },
    teams: {
      listAll: vi.fn().mockResolvedValue([]),
      getById: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      getByNameSlug: vi.fn().mockResolvedValue(null),
      queryByNameSlugPrefix: vi.fn().mockResolvedValue([]),
      upsertMany: vi.fn().mockResolvedValue(undefined),
    },
    rosters: {
      upsert: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
      getByTeamUuid: vi.fn().mockResolvedValue(null),
    },
    schedules: {
      get: vi.fn().mockResolvedValue(null),
      getSnapshotVersion: vi.fn().mockResolvedValue(undefined),
      replace: vi.fn().mockResolvedValue(undefined),
      replaceClubSchedule: vi.fn().mockResolvedValue(undefined),
      mergeMatchesForClub: vi.fn().mockResolvedValue(undefined),
      listMatchesForSportsclubs: vi.fn().mockResolvedValue([]),
      getForTeam: vi.fn().mockResolvedValue(null),
      listMatchesForTeam: vi.fn().mockResolvedValue([]),
      replaceForTeam: vi.fn().mockResolvedValue(undefined),
      syncTeamSchedulesFromClubSchedule: vi.fn().mockResolvedValue(undefined),
    },
    rankings: {
      get: vi.fn().mockResolvedValue(null),
      replace: vi.fn().mockResolvedValue(undefined),
    },
    teamLogos: {
      get: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue(undefined),
    },
    ops: {
      upsert: vi.fn().mockResolvedValue(undefined),
    },
  } satisfies SamsRepositories;
}

describe("processSamsProviderSqsBody", () => {
  it("parses EventBridge-wrapped SQS bodies", async () => {
    const repos = createMockRepos();
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubUpdated,
    );
    expect(fixture).toBeDefined();

    await processSamsProviderSqsBody(buildMockSamsProviderSqsBody(fixture!), repos);
    expect(repos.clubs.upsert).toHaveBeenCalledOnce();
  });
});

describe("processSamsProviderEvent", () => {
  let repos: SamsRepositories;

  beforeEach(() => {
    repos = createMockRepos();
  });

  it("persists Team.aliases on parent league teams without creating cup team rows", async () => {
    repos.teams.listAll = vi.fn().mockResolvedValue([
      {
        uuid: "existing-mv",
        sportsclubUuid: SEED_MV_CLUB.uuid,
        seasonUuid: SEED_SEASON.uuid,
        associationUuid: "assoc-1",
        updatedAt: "2020-01-01T00:00:00.000Z",
      },
    ]);

    await processSamsProviderEvent(
      parseSamsEventFromSqsBody(
        JSON.stringify({
          detail: {
            schemaVersion: "1.0.0",
            eventId: "evt-aliases",
            occurredAt: "2026-08-27T12:00:00.000Z",
            source: "sams-provider",
            type: SamsEventType.clubSeasonTeamsUpdated,
            sourceSyncId: "sync-aliases",
            snapshotVersion: "snap-aliases",
            payload: {
              club: { ...SEED_MV_CLUB, logoUrl: null },
              season: { ...SEED_SEASON, current: true },
              teams: [
                {
                  uuid: "league-team-1",
                  name: "Markgräfler Volleys 1",
                  slug: "markgraefler-volleys-1",
                  leagueUuid: "league-1",
                  leagueName: "Bezirksliga",
                  aliases: [
                    {
                      uuid: "cup-alias-1",
                      seasonUuid: SEED_SEASON.uuid,
                      competitionUuid: "comp-pokal",
                    },
                  ],
                },
              ],
              projectedAt: "2026-08-27T12:00:00.000Z",
            },
          },
        }),
      ),
      repos,
    );

    expect(repos.teams.upsert).toHaveBeenCalledOnce();
    const upserted = vi.mocked(repos.teams.upsert).mock.calls[0]?.[0];
    expect(upserted?.uuid).toBe("league-team-1");
    expect(upserted?.aliases).toEqual([
      {
        uuid: "cup-alias-1",
        seasonUuid: SEED_SEASON.uuid,
        competitionUuid: "comp-pokal",
      },
    ]);
    const upsertedUuids = vi.mocked(repos.teams.upsert).mock.calls.map((call) => call[0].uuid);
    expect(upsertedUuids).not.toContain("cup-alias-1");
  });

  it("indexes own and opponent cup team logos from competition schedule matches", async () => {
    await processSamsProviderEvent(
      parseSamsEventFromSqsBody(
        JSON.stringify({
          detail: {
            schemaVersion: "1.0.0",
            eventId: "evt-cup-schedule",
            occurredAt: "2026-08-27T12:00:00.000Z",
            source: "sams-provider",
            type: SamsEventType.clubMatchScheduleUpdated,
            sourceSyncId: "sync-cup",
            snapshotVersion: "snap-cup",
            payload: {
              club: { ...SEED_MV_CLUB, logoUrl: null },
              season: { ...SEED_SEASON, current: true },
              matches: [
                {
                  uuid: "cup-match-1",
                  date: "2026-10-15",
                  time: "19:00",
                  series: "competition",
                  competitionUuid: "comp-pokal",
                  competitionName: "Verbandspokal Herren",
                  seasonUuid: SEED_SEASON.uuid,
                  team1: {
                    uuid: "cup-alias-home",
                    name: "Markgräfler Volleys 1",
                    sportsclubUuid: SEED_MV_CLUB.uuid,
                    logoUrl: "https://cdn.example/home.svg",
                  },
                  team2: {
                    uuid: "cup-opponent",
                    name: "Gegner Pokal",
                    sportsclubUuid: "opponent-club",
                    logoUrl: "https://cdn.example/opp.svg",
                  },
                  hasResult: false,
                },
              ],
              projectedAt: "2026-08-27T12:00:00.000Z",
              cachedAt: "2026-08-27T12:00:00.000Z",
              isStale: false,
            },
          },
        }),
      ),
      repos,
    );

    expect(repos.schedules.replaceClubSchedule).toHaveBeenCalledOnce();
    const schedule = vi.mocked(repos.schedules.replaceClubSchedule).mock.calls[0]?.[0];
    expect(schedule?.matches[0]?.series).toBe("competition");
    expect(schedule?.matches[0]?.competitionName).toBe("Verbandspokal Herren");

    const teamLogoUuids = vi
      .mocked(repos.teamLogos.upsert)
      .mock.calls.map((call) => call[0].teamUuid)
      .sort();
    expect(teamLogoUuids).toEqual(["cup-alias-home", "cup-opponent"]);
  });

  it("preserves ranking-hydrated CDN team logos and club logoImageLink on schedule ingest", async () => {
    const cdnLogo = "https://media.test.markgraefler-volleys.de/sams-logos/league-team.png";
    repos.teamLogos.get = vi.fn().mockImplementation(async (teamUuid: string) => {
      if (teamUuid === "league-team-home") {
        return {
          type: "teamlogo",
          teamUuid,
          logoUrl: cdnLogo,
          updatedAt: "2026-01-01T00:00:00.000Z",
          ttl: 1,
        };
      }
      return null;
    });
    repos.clubs.getById = vi.fn().mockImplementation(async (sportsclubUuid: string) => {
      if (sportsclubUuid === SEED_MV_CLUB.uuid) {
        return {
          type: "club",
          sportsclubUuid,
          name: SEED_MV_CLUB.name,
          nameSlug: SEED_MV_CLUB.slug,
          logoImageLink: "https://provider.example/existing-club.svg",
          updatedAt: "2026-01-01T00:00:00.000Z",
          ttl: 1,
        };
      }
      return null;
    });

    await processSamsProviderEvent(
      parseSamsEventFromSqsBody(
        JSON.stringify({
          detail: {
            schemaVersion: "1.0.0",
            eventId: "evt-preserve-cdn-schedule",
            occurredAt: "2026-08-27T12:00:00.000Z",
            source: "sams-provider",
            type: SamsEventType.clubMatchScheduleUpdated,
            sourceSyncId: "sync-preserve-cdn",
            snapshotVersion: "snap-preserve-cdn",
            payload: {
              club: { ...SEED_MV_CLUB, logoUrl: null },
              season: { ...SEED_SEASON, current: true },
              matches: [
                {
                  uuid: "league-match-preserve",
                  date: "2026-10-15",
                  time: "19:00",
                  series: "league",
                  leagueUuid: "league-1",
                  seasonUuid: SEED_SEASON.uuid,
                  team1: {
                    uuid: "league-team-home",
                    name: "Markgräfler Volleys 1",
                    sportsclubUuid: SEED_MV_CLUB.uuid,
                    logoUrl: "https://provider.example/raw-home.svg",
                  },
                  team2: {
                    uuid: "league-opponent",
                    name: "Gegner",
                    sportsclubUuid: "opponent-club",
                    logoUrl: "https://provider.example/raw-opp.svg",
                  },
                  hasResult: false,
                },
              ],
              projectedAt: "2026-08-27T12:00:00.000Z",
              cachedAt: "2026-08-27T12:00:00.000Z",
              isStale: false,
            },
          },
        }),
      ),
      repos,
    );

    const teamLogoUpserts = vi.mocked(repos.teamLogos.upsert).mock.calls.map((call) => call[0]);
    expect(teamLogoUpserts.map((entry) => entry.teamUuid)).toEqual(["league-opponent"]);
    expect(teamLogoUpserts[0]?.logoUrl).toBe("https://provider.example/raw-opp.svg");
    expect(repos.clubs.upsert).not.toHaveBeenCalled();
  });

  it("preserves CDN team logos on match-block ingest and indexes missing logos", async () => {
    const cdnLogo = "https://media.test.markgraefler-volleys.de/sams-logos/cup-alias-home.png";
    repos.teamLogos.get = vi.fn().mockImplementation(async (teamUuid: string) => {
      if (teamUuid === "cup-alias-home") {
        return {
          type: "teamlogo",
          teamUuid,
          logoUrl: cdnLogo,
          updatedAt: "2026-01-01T00:00:00.000Z",
          ttl: 1,
        };
      }
      return null;
    });

    await processSamsProviderEvent(
      parseSamsEventFromSqsBody(
        JSON.stringify({
          detail: {
            schemaVersion: "1.0.0",
            eventId: "evt-preserve-cdn-block",
            occurredAt: "2026-08-27T12:00:00.000Z",
            source: "sams-provider",
            type: SamsEventType.matchBlockUpdated,
            sourceSyncId: "sync-preserve-cdn-block",
            snapshotVersion: "snap-preserve-cdn-block",
            payload: {
              matchBlockId: "block-pokal-1",
              series: "competition",
              competitionUuid: "comp-pokal",
              competitionName: "Verbandspokal Herren",
              date: "2026-10-15",
              refreshState: "fresh",
              nextRefreshAfter: null,
              matchUuids: ["cup-match-block"],
              matches: [
                {
                  uuid: "cup-match-block",
                  date: "2026-10-15",
                  time: "19:00",
                  series: "competition",
                  competitionUuid: "comp-pokal",
                  competitionName: "Verbandspokal Herren",
                  seasonUuid: SEED_SEASON.uuid,
                  team1: {
                    uuid: "cup-alias-home",
                    name: "Markgräfler Volleys 1",
                    sportsclubUuid: SEED_MV_CLUB.uuid,
                    logoUrl: "https://provider.example/raw-home.svg",
                  },
                  team2: {
                    uuid: "cup-opponent",
                    name: "Gegner Pokal",
                    sportsclubUuid: "opponent-club",
                    logoUrl: "https://provider.example/raw-opp.svg",
                  },
                  hasResult: false,
                },
              ],
              cachedAt: "2026-08-27T12:00:00.000Z",
              isStale: false,
            },
          },
        }),
      ),
      repos,
    );

    const teamLogoUpserts = vi.mocked(repos.teamLogos.upsert).mock.calls.map((call) => call[0]);
    expect([...new Set(teamLogoUpserts.map((entry) => entry.teamUuid))].sort()).toEqual([
      "cup-opponent",
    ]);
    expect(teamLogoUpserts.every((entry) => entry.teamUuid !== "cup-alias-home")).toBe(true);
    expect(teamLogoUpserts[0]?.logoUrl).toBe("https://provider.example/raw-opp.svg");
  });

  it("keeps the first match-side logo in a payload when later matches repeat the team", async () => {
    await processSamsProviderEvent(
      parseSamsEventFromSqsBody(
        JSON.stringify({
          detail: {
            schemaVersion: "1.0.0",
            eventId: "evt-first-logo",
            occurredAt: "2026-08-27T12:00:00.000Z",
            source: "sams-provider",
            type: SamsEventType.clubMatchScheduleUpdated,
            sourceSyncId: "sync-first-logo",
            snapshotVersion: "snap-first-logo",
            payload: {
              club: { ...SEED_MV_CLUB, logoUrl: null },
              season: { ...SEED_SEASON, current: true },
              matches: [
                {
                  uuid: "match-first-logo",
                  date: "2026-10-15",
                  time: "19:00",
                  series: "league",
                  leagueUuid: "league-1",
                  seasonUuid: SEED_SEASON.uuid,
                  team1: {
                    uuid: "league-team-home",
                    name: "Markgräfler Volleys 1",
                    sportsclubUuid: SEED_MV_CLUB.uuid,
                    logoUrl: "https://provider.example/first.svg",
                  },
                  team2: {
                    uuid: "league-opponent-a",
                    name: "Gegner A",
                    sportsclubUuid: "opponent-a",
                    logoUrl: "https://provider.example/opp-a.svg",
                  },
                  hasResult: false,
                },
                {
                  uuid: "match-second-logo",
                  date: "2026-10-22",
                  time: "19:00",
                  series: "league",
                  leagueUuid: "league-1",
                  seasonUuid: SEED_SEASON.uuid,
                  team1: {
                    uuid: "league-opponent-b",
                    name: "Gegner B",
                    sportsclubUuid: "opponent-b",
                    logoUrl: "https://provider.example/opp-b.svg",
                  },
                  team2: {
                    uuid: "league-team-home",
                    name: "Markgräfler Volleys 1",
                    sportsclubUuid: SEED_MV_CLUB.uuid,
                    logoUrl: "https://provider.example/second.svg",
                  },
                  hasResult: false,
                },
              ],
              projectedAt: "2026-08-27T12:00:00.000Z",
              cachedAt: "2026-08-27T12:00:00.000Z",
              isStale: false,
            },
          },
        }),
      ),
      repos,
    );

    const homeUpsert = vi
      .mocked(repos.teamLogos.upsert)
      .mock.calls.map((call) => call[0])
      .find((entry) => entry.teamUuid === "league-team-home");
    expect(homeUpsert?.logoUrl).toBe("https://provider.example/first.svg");
  });

  it("upserts club-season teams and removes stale teams", async () => {
    repos.teams.listAll = vi.fn().mockResolvedValue([
      {
        uuid: "stale-team-mv",
        sportsclubUuid: SEED_MV_CLUB.uuid,
        seasonUuid: "season-mv-2026-27",
        updatedAt: "2020-01-01T00:00:00.000Z",
      },
    ]);

    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubSeasonTeamsUpdated,
    );
    expect(fixture).toBeDefined();

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(repos.teams.delete).toHaveBeenCalledWith("stale-team-mv");
    expect(repos.teams.upsert).toHaveBeenCalled();
    const upsertedUuids = vi.mocked(repos.teams.upsert).mock.calls.map((call) => call[0].uuid);
    expect(upsertedUuids).toContain(SEED_MV_TEAMS[0].uuid);
  });

  it("removes stale teams from prior seasons for the same club", async () => {
    repos.teams.listAll = vi.fn().mockResolvedValue([
      {
        uuid: "legacy-team-season-old",
        sportsclubUuid: SEED_MV_CLUB.uuid,
        seasonUuid: "season-legacy",
        updatedAt: "2020-01-01T00:00:00.000Z",
      },
    ]);

    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubSeasonTeamsUpdated,
    );
    expect(fixture).toBeDefined();

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(repos.teams.delete).toHaveBeenCalledWith("legacy-team-season-old");
  });

  it("removes duplicate clubs that share the same slug", async () => {
    repos.clubs.queryByNameSlugPrefix = vi.fn().mockResolvedValue([
      {
        sportsclubUuid: "club-legacy",
        nameSlug: "markgraefler-volleys",
        updatedAt: "2020-01-01T00:00:00.000Z",
      },
    ]);

    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubUpdated,
    );
    expect(fixture).toBeDefined();

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(repos.clubs.delete).toHaveBeenCalledWith("club-legacy");
    expect(repos.clubs.upsert).toHaveBeenCalledOnce();
  });

  it("replaces league ranking projections", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.leagueRankingUpdated,
    );
    expect(fixture).toBeDefined();

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(repos.rankings.replace).toHaveBeenCalledOnce();
  });

  it("stores league and season labels from the provider ranking event", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.leagueRankingUpdated,
    );
    expect(fixture).toBeDefined();

    vi.mocked(uploadClubLogoToS3).mockImplementation(async (_bucket, sportsclubUuid) => {
      return `sams-logos/${sportsclubUuid}.png`;
    });

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(repos.rankings.replace).toHaveBeenCalledWith(
      expect.objectContaining({
        leagueName: SEED_MV_TEAMS[0].leagueName,
        seasonName: SEED_SEASON.name,
        teams: expect.arrayContaining([
          expect.objectContaining({
            uuid: SEED_MV_TEAMS[0].uuid,
            sportsclubUuid: SEED_MV_CLUB.uuid,
            logoUrl: expect.stringMatching(/^https:\/\//),
          }),
        ]),
      }),
    );
  });

  it("uploads opponent logos when no club row exists", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.leagueRankingUpdated,
    );
    expect(fixture).toBeDefined();

    vi.mocked(uploadClubLogoToS3).mockResolvedValue("sams-logos/opponent.png");

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(uploadClubLogoToS3).toHaveBeenCalled();
    const replaceInput = vi.mocked(repos.rankings.replace).mock.calls.at(-1)?.[0];
    expect(
      replaceInput?.teams.some((team) => team.logoUrl?.includes("provider") || team.logoUrl),
    ).toBe(true);
  });

  it("upserts team logo index entries keyed by ranking team UUID", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.leagueRankingUpdated,
    );
    expect(fixture).toBeDefined();

    vi.mocked(uploadClubLogoToS3).mockImplementation(async (_bucket, sportsclubUuid) => {
      return `sams-logos/${sportsclubUuid}.png`;
    });

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(repos.teamLogos.upsert).toHaveBeenCalled();
    const teamLogoUpserts = vi.mocked(repos.teamLogos.upsert).mock.calls.map((call) => call[0]);
    expect(teamLogoUpserts.every((entry) => entry.teamUuid && entry.logoUrl)).toBe(true);
  });

  it("writes team logos before ranking snapshot so a logo failure leaves retry eligible", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.leagueRankingUpdated,
    );
    expect(fixture).toBeDefined();

    vi.mocked(uploadClubLogoToS3).mockImplementation(async (_bucket, sportsclubUuid) => {
      return `sams-logos/${sportsclubUuid}.png`;
    });
    repos.teamLogos.upsert = vi.fn().mockRejectedValue(new Error("logo write failed"));

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await expect(processSamsProviderEvent(event, repos)).rejects.toThrow("logo write failed");

    expect(repos.teamLogos.upsert).toHaveBeenCalled();
    expect(repos.rankings.replace).not.toHaveBeenCalled();
  });

  it("retries logo index hydration after a prior logo failure when snapshot is still uncommitted", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.leagueRankingUpdated,
    );
    expect(fixture).toBeDefined();

    vi.mocked(uploadClubLogoToS3).mockImplementation(async (_bucket, sportsclubUuid) => {
      return `sams-logos/${sportsclubUuid}.png`;
    });

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    repos.teamLogos.upsert = vi.fn().mockRejectedValueOnce(new Error("logo write failed"));
    await expect(processSamsProviderEvent(event, repos)).rejects.toThrow("logo write failed");
    expect(repos.rankings.replace).not.toHaveBeenCalled();

    repos.teamLogos.upsert = vi.fn().mockResolvedValue(undefined);
    await processSamsProviderEvent(event, repos);

    expect(repos.teamLogos.upsert).toHaveBeenCalled();
    expect(repos.rankings.replace).toHaveBeenCalledOnce();
  });

  it("merges club schedule updates and keeps matches outside the provider window", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubMatchScheduleUpdated,
    );
    expect(fixture).toBeDefined();
    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    if (event.type !== SamsEventType.clubMatchScheduleUpdated) {
      throw new Error("expected club match schedule fixture");
    }

    const historicalMatch = {
      uuid: "season-opener",
      date: "2026-07-01",
      time: "18:00",
      seasonUuid: event.payload.season.uuid,
      team1: { uuid: "t1", name: "Home" },
      team2: { uuid: "t2", name: "Away" },
      hasResult: true,
      result: { winner: "t1", setPoints: "3:0" },
    };
    repos.schedules.get = vi.fn().mockResolvedValue({
      snapshotVersion: "previous-version",
      matches: [historicalMatch],
    });

    await processSamsProviderEvent(event, repos);

    expect(repos.schedules.replaceClubSchedule).toHaveBeenCalledOnce();
    const scheduleInput = vi.mocked(repos.schedules.replaceClubSchedule).mock.calls[0]?.[0];
    const storedUuids = scheduleInput?.matches.map((match) => match.uuid) ?? [];
    expect(storedUuids).toContain("season-opener");
    expect(storedUuids.length).toBeGreaterThan(event.payload.matches.length);
  });

  it("replaces club match schedule projections", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubMatchScheduleUpdated,
    );
    expect(fixture).toBeDefined();

    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    await processSamsProviderEvent(event, repos);

    expect(repos.schedules.replaceClubSchedule).toHaveBeenCalledOnce();
    const scheduleInput = vi.mocked(repos.schedules.replaceClubSchedule).mock.calls[0]?.[0];
    expect(scheduleInput?.matches.length).toBeGreaterThan(0);
  });

  it("processes full seed fixture stream including schedule", async () => {
    for (const fixture of samsProviderEventFixtures) {
      const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture));
      await processSamsProviderEvent(event, repos);
    }

    expect(repos.schedules.replaceClubSchedule).toHaveBeenCalledOnce();
  });

  it("ignores reserved event types gracefully", async () => {
    await processSamsProviderEvent(
      parseSamsEventFromSqsBody(
        JSON.stringify({
          detail: {
            schemaVersion: "1.0.0",
            eventId: "evt-3",
            occurredAt: "2026-08-27T12:00:00.000Z",
            source: "sams-provider",
            type: SamsEventType.syncFailed,
            sourceSyncId: "sync-3",
            snapshotVersion: "deadbeefdeadbeef",
            payload: { job: "teams-sync", message: "failed" },
          },
        }),
      ),
      repos,
    );

    expect(repos.clubs.upsert).not.toHaveBeenCalled();
    expect(repos.rankings.replace).not.toHaveBeenCalled();
  });

  it("skips club upsert when snapshotVersion is unchanged", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubUpdated,
    );
    expect(fixture).toBeDefined();
    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    repos.clubs.getById = vi.fn().mockResolvedValue({ snapshotVersion: event.snapshotVersion });

    await processSamsProviderEvent(event, repos);

    expect(repos.clubs.upsert).not.toHaveBeenCalled();
  });

  it("skips club-season teams replace when snapshotVersion is unchanged", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubSeasonTeamsUpdated,
    );
    expect(fixture).toBeDefined();
    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    expect(event.type).toBe(SamsEventType.clubSeasonTeamsUpdated);
    if (event.type !== SamsEventType.clubSeasonTeamsUpdated) return;

    repos.teams.listAll = vi.fn().mockResolvedValue([
      {
        uuid: "existing-team",
        sportsclubUuid: event.payload.club.uuid,
        seasonUuid: event.payload.season.uuid,
        snapshotVersion: event.snapshotVersion,
        updatedAt: "2020-01-01T00:00:00.000Z",
      },
    ]);

    await processSamsProviderEvent(event, repos);

    expect(repos.teams.upsert).not.toHaveBeenCalled();
    expect(repos.teams.delete).not.toHaveBeenCalled();
  });

  it("skips club schedule replace when snapshotVersion is unchanged", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.clubMatchScheduleUpdated,
    );
    expect(fixture).toBeDefined();
    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    repos.schedules.get = vi.fn().mockResolvedValue({ snapshotVersion: event.snapshotVersion });

    await processSamsProviderEvent(event, repos);

    expect(repos.schedules.replaceClubSchedule).not.toHaveBeenCalled();
  });

  it("skips ranking replace when snapshotVersion is unchanged", async () => {
    const fixture = samsProviderEventFixtures.find(
      (entry) => entry.type === SamsEventType.leagueRankingUpdated,
    );
    expect(fixture).toBeDefined();
    const event = parseSamsEventFromSqsBody(buildMockSamsProviderSqsBody(fixture!));
    expect(event.type).toBe(SamsEventType.leagueRankingUpdated);
    if (event.type !== SamsEventType.leagueRankingUpdated) return;

    repos.rankings.get = vi.fn().mockResolvedValue({
      snapshotVersion: event.snapshotVersion,
    });

    await processSamsProviderEvent(event, repos);

    expect(repos.rankings.replace).not.toHaveBeenCalled();
    expect(repos.teamLogos.upsert).not.toHaveBeenCalled();
  });
});
