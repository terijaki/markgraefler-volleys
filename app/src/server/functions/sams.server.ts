/**
 * SAMS server-only implementation — DB projections and live ticker.
 *
 * Import protection (`.server.ts` suffix) keeps this module out of client bundles.
 * Server function wrappers live in `sams.ts`; tests import helpers from here.
 */

import { createCacheKey, createExpiringCache, getOrSetExpiringCacheValue } from "@utils/cache";
import dayjs from "dayjs";
import { z } from "zod";
import {
  type LeagueMatch,
  type LeagueMatchesResponse,
  LeagueMatchesResponseSchema,
  type LiveMatch,
  type LiveTickerResponse,
  LiveTickerResponseSchema,
  type RankingResponse,
  RankingResponseSchema,
} from "@/lambda/sams/types";
import {
  samsRankingProjectionRepository,
  samsScheduleProjectionRepository,
  samsTeamLogoRepository,
} from "@/lib/db/repositories";
import { resolveSamsLiveMatchStartTimeMs } from "@webapp/utils/samsLiveMatchStartTime";
import {
  getAllSamsClubs,
  getAllSamsTeams,
  getSamsClubByNameSlug,
  getSamsClubBySportsclubUuid,
  getSamsRosterByTeamUuid,
  getSamsTeamByUuid,
} from "../queries";
import { parseServerData } from "../schema-parse";
import {
  dedupeSamsMatchesByUuid,
  expandSamsTeamUuidFilter,
  getOwnedSamsTeamUuids,
  pickSyncedSeasonUuid,
  SAMS_TARGET_CLUB_SLUGS,
  shouldResolveDefaultSamsSportsclubs,
} from "@/utils/sams";
import {
  buildLeagueOrderingContext,
  calculateLastResultCap,
  sortLeagueUuidsByLevels,
} from "@webapp/utils/ranking";
import { resolveClubLogoUrl } from "@/utils/sams-club-logo";

const MEDIA_CLOUDFRONT_URL = () => process.env.MEDIA_CLOUDFRONT_URL || "";

const TICKER_FETCH_TIMEOUT_MS = 10_000;

export type SamsMatchesInput = {
  league?: string;
  season?: string;
  sportsclub?: string;
  team?: string;
  limit?: number;
  range?: "past" | "future";
};

async function resolveConfiguredSamsSportsclubUuidsFromStorage(): Promise<string[]> {
  const configuredClubs = await Promise.all(
    SAMS_TARGET_CLUB_SLUGS.map(async (clubSlug) => ({
      clubSlug,
      club: await getSamsClubByNameSlug(clubSlug),
    })),
  );

  const missingClubSlugs = configuredClubs
    .filter(({ club }) => !club?.sportsclubUuid)
    .map(({ clubSlug }) => clubSlug);

  if (missingClubSlugs.length > 0) {
    console.warn("Failed to resolve configured SAMS clubs", { missingClubSlugs });
  }

  return configuredClubs.flatMap(({ club }) => (club?.sportsclubUuid ? [club.sportsclubUuid] : []));
}

export function resolveEffectiveSamsSportsclubUuids(
  input: Pick<SamsMatchesInput, "league" | "sportsclub" | "team">,
  defaultSportsclubUuids: readonly string[],
): string[] {
  if (input.sportsclub) return [input.sportsclub];
  if (!shouldResolveDefaultSamsSportsclubs(input)) return [];
  return [...defaultSportsclubUuids];
}

export function createSamsMatchesCacheKey(
  input: SamsMatchesInput,
  sportsclubUuids: readonly string[],
): string {
  return createCacheKey({
    type: "sams_matches",
    league: input.league,
    season: input.season,
    sportsclubUuids,
    team: input.team,
    limit: input.limit,
    range: input.range,
  });
}

type ResolvedSamsMatchesQuery = {
  league?: string;
  season?: string;
  sportsclub?: string;
  team?: string;
  limit?: number;
  range?: "past" | "future";
  effectiveSportsclubUuids: string[];
  cacheKey: string;
};

async function resolveSyncedSeasonUuid(): Promise<string | undefined> {
  try {
    const syncedTeams = await getAllSamsTeams();
    const preferredSportsclubUuids = await resolveConfiguredSamsSportsclubUuidsFromStorage();
    return pickSyncedSeasonUuid(syncedTeams.items, preferredSportsclubUuids, {
      onDisagreement: (seasonUuids) => {
        console.warn("Synced SAMS teams disagree on season UUID", { seasonUuids });
      },
    });
  } catch (error) {
    console.warn("Failed to resolve synced SAMS season UUID; continuing without season filter", {
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

/** Resolves effective SAMS match query params and cache key (without auto season lookup). */
export async function resolveSamsMatchesQuery(
  data?: SamsMatchesInput,
  options?: {
    defaultSportsclubUuids?: readonly string[];
  },
): Promise<ResolvedSamsMatchesQuery | null> {
  const { league, season, sportsclub, team } = data || {};

  const shouldUseDefaultSportsclubs = shouldResolveDefaultSamsSportsclubs({
    league,
    sportsclub,
    team,
  });
  const defaultSportsclubUuids =
    options?.defaultSportsclubUuids ??
    (shouldUseDefaultSportsclubs ? await resolveConfiguredSamsSportsclubUuidsFromStorage() : []);
  if (shouldUseDefaultSportsclubs && defaultSportsclubUuids.length === 0 && !team) {
    return null;
  }

  const effectiveSportsclubUuids = resolveEffectiveSamsSportsclubUuids(
    { league, sportsclub, team },
    defaultSportsclubUuids,
  );

  const cacheKey = createSamsMatchesCacheKey(
    {
      league,
      season,
      sportsclub,
      team,
      limit: data?.limit,
      range: data?.range,
    },
    effectiveSportsclubUuids,
  );

  return {
    league,
    season,
    sportsclub,
    team,
    limit: data?.limit,
    range: data?.range,
    effectiveSportsclubUuids,
    cacheKey,
  };
}

async function resolveSeasonScopedSamsMatchesQuery(
  data: SamsMatchesInput | undefined,
  baseQuery: ResolvedSamsMatchesQuery,
  seasonUuid?: string,
): Promise<ResolvedSamsMatchesQuery | null> {
  if (baseQuery.season) return baseQuery;

  const syncedSeason = seasonUuid ?? (await resolveSyncedSeasonUuid());
  if (!syncedSeason) return null;

  return {
    ...baseQuery,
    season: syncedSeason,
    cacheKey: createSamsMatchesCacheKey(
      {
        league: data?.league,
        season: syncedSeason,
        sportsclub: data?.sportsclub,
        team: data?.team,
        limit: data?.limit,
        range: data?.range,
      },
      baseQuery.effectiveSportsclubUuids,
    ),
  };
}

type SamsProjectionLoadContext = {
  seasonUuid?: string;
  sportsclubUuids?: readonly string[];
};

async function loadMatchesFromProjections({
  league,
  season,
  team,
  sportsclubUuids,
}: Pick<SamsMatchesInput, "league" | "season" | "team"> & {
  sportsclubUuids: readonly string[];
}): Promise<LeagueMatch[]> {
  if (!season) return [];

  let matches: LeagueMatch[];

  if (team) {
    const { items: samsTeams } = await getAllSamsTeams();
    const teamUuidSet = expandSamsTeamUuidFilter(team, samsTeams);
    const matchesByTeam = await Promise.all(
      [...teamUuidSet].map((teamUuid) =>
        samsScheduleProjectionRepository.listMatchesForTeam(teamUuid, season),
      ),
    );
    matches = matchesByTeam.flat();
    if (matches.length === 0) {
      const parentOrAliasTeam =
        samsTeams.find((samsTeam) => samsTeam.uuid === team) ??
        samsTeams.find((samsTeam) => (samsTeam.aliases ?? []).some((alias) => alias.uuid === team));
      const fallbackSportsclubUuids = parentOrAliasTeam?.sportsclubUuid
        ? [parentOrAliasTeam.sportsclubUuid]
        : sportsclubUuids;
      if (fallbackSportsclubUuids.length === 0) return [];

      const clubMatches = await samsScheduleProjectionRepository.listMatchesForSportsclubs(
        fallbackSportsclubUuids,
        season,
      );
      matches = clubMatches.filter(
        (match) =>
          teamUuidSet.has(match._embedded?.team1?.uuid ?? "") ||
          teamUuidSet.has(match._embedded?.team2?.uuid ?? ""),
      );
    }
  } else if (sportsclubUuids.length === 0) {
    return [];
  } else {
    matches = await samsScheduleProjectionRepository.listMatchesForSportsclubs(
      sportsclubUuids,
      season,
    );
    // Club schedule rows can be empty while per-team schedules exist (team pages load by team UUID).
    if (matches.length === 0) {
      const cmsLinkedTeamUuids = await resolveCmsLinkedSamsTeamUuids();
      if (cmsLinkedTeamUuids.length > 0) {
        matches = await loadScheduleMatchesForSamsTeamUuids(cmsLinkedTeamUuids);
      }
    }
  }

  if (league) {
    matches = matches.filter((match) => match.leagueUuid === league);
  }

  return dedupeSamsMatchesByUuid(matches);
}

async function resolveCmsLinkedSamsTeamUuids(): Promise<string[]> {
  const { getPublicTeams } = await import("@webapp/content");
  const { items } = getPublicTeams();
  return items
    .map((team) => team.sbvvTeamId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/** Parent league UUIDs plus seasonal cup/tournament aliases from synced teams. */
export async function resolveExpandedSamsTeamUuidSet(
  teamUuids: readonly string[],
): Promise<Set<string>> {
  if (teamUuids.length === 0) return new Set();

  const { items: samsTeams } = await getAllSamsTeams();
  const teamUuidSet = new Set<string>();
  for (const teamUuid of teamUuids) {
    for (const expanded of expandSamsTeamUuidFilter(teamUuid, samsTeams)) {
      teamUuidSet.add(expanded);
    }
  }
  return teamUuidSet;
}

function resolveSeasonUuidForTeamFilter(
  teamUuid: string,
  samsTeams: readonly {
    uuid: string;
    seasonUuid: string;
    aliases?: readonly { uuid: string; seasonUuid: string }[];
  }[],
  defaultSeasonUuid: string,
): string {
  for (const team of samsTeams) {
    if (team.uuid === teamUuid) return team.seasonUuid;
    const alias = (team.aliases ?? []).find((entry) => entry.uuid === teamUuid);
    if (alias) return alias.seasonUuid || team.seasonUuid;
  }
  return defaultSeasonUuid;
}

/** Schedule projection matches for one or more SAMS team UUIDs (ICS calendar, etc.). */
export async function loadScheduleMatchesForSamsTeamUuids(
  teamUuids: string[],
): Promise<LeagueMatch[]> {
  if (teamUuids.length === 0) return [];

  const sportsclubUuids = await resolveConfiguredSamsSportsclubUuidsFromStorage();
  const { items: samsTeams } = await getAllSamsTeams();
  const defaultSeasonUuid = pickSyncedSeasonUuid(samsTeams, sportsclubUuids);
  if (!defaultSeasonUuid) return [];

  const matchesByTeam = await Promise.all(
    teamUuids.map((teamUuid) =>
      loadMatchesFromProjections({
        team: teamUuid,
        season: resolveSeasonUuidForTeamFilter(teamUuid, samsTeams, defaultSeasonUuid),
        sportsclubUuids,
      }),
    ),
  );

  return dedupeSamsMatchesByUuid(matchesByTeam.flat());
}

function isPastProjectionMatch(
  match: { results?: { winner?: string | null } | null; date?: string | null },
  anchor = dayjs(),
): boolean {
  if (match.results?.winner) return true;
  if (match.date && anchor.isAfter(dayjs(match.date), "day")) return true;
  return false;
}

async function buildMatchesResponse(
  data: SamsMatchesInput | undefined,
  query: ResolvedSamsMatchesQuery,
): Promise<LeagueMatchesResponse> {
  const { league, season, team, effectiveSportsclubUuids } = query;
  const allMatches = await loadMatchesFromProjections({
    league,
    season,
    team,
    sportsclubUuids: effectiveSportsclubUuids,
  });

  let filteredMatches = allMatches;
  if (data?.range === "future") {
    filteredMatches = allMatches.filter((match) => !isPastProjectionMatch(match));
    filteredMatches.sort((a, b) =>
      !a.date ? 1 : !b.date ? -1 : dayjs(a.date).isBefore(dayjs(b.date)) ? -1 : 1,
    );
  } else if (data?.range === "past") {
    filteredMatches = allMatches.filter((match) => isPastProjectionMatch(match));
    filteredMatches.sort((a, b) =>
      !a.date ? 1 : !b.date ? -1 : dayjs(a.date).isAfter(dayjs(b.date)) ? -1 : 1,
    );
  }

  if (data?.limit) filteredMatches = filteredMatches.slice(0, data.limit);

  return parseServerData(
    LeagueMatchesResponseSchema,
    { matches: filteredMatches, timestamp: new Date().toISOString() },
    "Failed to parse SAMS matches response",
  );
}

async function fetchSamsRankingsByLeagueUuid(leagueUuid: string): Promise<RankingResponse> {
  const seasonUuid = await resolveSyncedSeasonUuid();
  if (!seasonUuid) throw new Error("No synced SAMS season available for rankings");

  const projection = await samsRankingProjectionRepository.get(leagueUuid, seasonUuid);
  if (!projection || projection.teams.length === 0) {
    throw new Error("No rankings found for this league");
  }

  return parseServerData(
    RankingResponseSchema,
    {
      teams: projection.teams,
      timestamp: projection.updatedAt,
      leagueUuid,
      leagueName: projection.leagueName,
      seasonName: projection.seasonName,
    },
    "Failed to parse SAMS rankings response",
  );
}

async function loadRankingProjectionForSeason(
  leagueUuid: string,
  seasonUuid: string,
): Promise<RankingResponse | null> {
  const projection = await samsRankingProjectionRepository.get(leagueUuid, seasonUuid);
  if (!projection) return null;

  return parseServerData(
    RankingResponseSchema,
    {
      teams: projection.teams,
      timestamp: projection.updatedAt,
      leagueUuid,
      leagueName: projection.leagueName,
      seasonName: projection.seasonName,
    },
    "Failed to parse SAMS rankings projection",
  );
}

// ── SAMS projections — Matches ───────────────────────────────────────────────

export async function handleGetSamsMatches(data?: SamsMatchesInput) {
  const resolvedQuery = await resolveSamsMatchesQuery(data);
  if (!resolvedQuery) {
    console.warn("No configured SAMS sportsclub UUIDs resolved; returning empty matches", {
      league: data?.league,
      season: data?.season,
    });
    return parseServerData(
      LeagueMatchesResponseSchema,
      { matches: [], timestamp: new Date().toISOString() },
      "Failed to parse empty SAMS matches response",
    );
  }

  let activeQuery = resolvedQuery;
  if (!activeQuery.season) {
    const seasonScopedQuery = await resolveSeasonScopedSamsMatchesQuery(data, resolvedQuery);
    if (!seasonScopedQuery) {
      return parseServerData(
        LeagueMatchesResponseSchema,
        { matches: [], timestamp: new Date().toISOString() },
        "Failed to parse empty SAMS matches response",
      );
    }
    activeQuery = seasonScopedQuery;
  }

  return buildMatchesResponse(data, activeQuery);
}

// ── SAMS projections — Rankings ──────────────────────────────────────────────

export async function handleGetSamsRankingsByLeagueUuids(leagueUuids: string[]) {
  return Promise.all(leagueUuids.map((leagueUuid) => fetchSamsRankingsByLeagueUuid(leagueUuid)));
}

export async function handleGetSamsRankingByLeagueUuid(leagueUuid: string) {
  return fetchSamsRankingsByLeagueUuid(leagueUuid);
}

/** Load ranking projections for route loaders (null when projection row is missing). */
export async function loadSamsRankingsProjection(
  leagueUuids: string[],
  context?: Pick<SamsProjectionLoadContext, "seasonUuid">,
) {
  const seasonUuid = context?.seasonUuid ?? (await resolveSyncedSeasonUuid());
  if (!seasonUuid) return [];

  const results = await Promise.all(
    leagueUuids.map((leagueUuid) => loadRankingProjectionForSeason(leagueUuid, seasonUuid)),
  );
  return results.filter((result): result is RankingResponse => result !== null);
}

/** Load match projections for route loaders (null when no matches or unresolved query). */
export async function loadSamsMatchesProjection(
  data?: SamsMatchesInput,
  context?: SamsProjectionLoadContext,
) {
  const resolvedQuery = await resolveSamsMatchesQuery(data, {
    defaultSportsclubUuids: context?.sportsclubUuids,
  });
  if (!resolvedQuery) return null;

  let activeQuery = resolvedQuery;
  if (!activeQuery.season) {
    const seasonScopedQuery = await resolveSeasonScopedSamsMatchesQuery(
      data,
      resolvedQuery,
      data?.season ?? context?.seasonUuid,
    );
    if (!seasonScopedQuery) return null;
    activeQuery = seasonScopedQuery;
  }

  const response = await buildMatchesResponse(data, activeQuery);
  return response.matches.length > 0 ? response : null;
}

const TABELLE_GAMES_PER_TEAM = 2.3;

export async function handleLoadTabelleRouteData() {
  const { getPublicTeams } = await import("@webapp/content");

  const [samsTeamsResult, teamsResult, sportsclubUuids] = await Promise.all([
    getAllSamsTeams(),
    Promise.resolve(getPublicTeams()),
    resolveConfiguredSamsSportsclubUuidsFromStorage(),
  ]);

  const syncedSeasonUuid = pickSyncedSeasonUuid(samsTeamsResult.items, sportsclubUuids);
  const teamsForSeason = syncedSeasonUuid
    ? samsTeamsResult.items.filter((team) => team.seasonUuid === syncedSeasonUuid)
    : samsTeamsResult.items;
  const orderingContext = buildLeagueOrderingContext(teamsForSeason);

  if (samsTeamsResult.items.length === 0) {
    return {
      leagueUuids: [],
      teams: teamsResult.items,
      lastResultCap: 6,
      ownedTeamUuids: [] as string[],
      rankingsByLeagueUuid: {} as Record<string, RankingResponse>,
      matches: undefined,
    };
  }

  const leagueLevels = Object.fromEntries(orderingContext.leagueLevelByUuid);
  const sortedLeagueUuids = sortLeagueUuidsByLevels({
    leagueUuids: orderingContext.leagueUuids,
    leagueLevels,
    leagueNameByUuid: orderingContext.leagueNameByUuid,
    leagueOrderByUuid: orderingContext.leagueOrderByUuid,
  });
  // Cap recent results from league team count only — aliases must not inflate the list.
  const leagueTeamCount = Math.max(samsTeamsResult.items.length, 1);
  const lastResultCap = calculateLastResultCap(leagueTeamCount, TABELLE_GAMES_PER_TEAM);
  const ownedTeamUuids = [...getOwnedSamsTeamUuids(teamsForSeason)].sort((left, right) =>
    left.localeCompare(right),
  );

  let rankingsByLeagueUuid: Record<string, RankingResponse> = {};
  let matches: LeagueMatchesResponse | undefined;
  const projectionContext: SamsProjectionLoadContext = {
    seasonUuid: syncedSeasonUuid,
    sportsclubUuids,
  };

  if (sortedLeagueUuids.length > 0) {
    const [rankingsResult, matchesResult] = await Promise.all([
      loadSamsRankingsProjection(sortedLeagueUuids, projectionContext),
      loadSamsMatchesProjection(
        { range: "past", limit: lastResultCap, season: syncedSeasonUuid },
        projectionContext,
      ),
    ]);
    rankingsByLeagueUuid = Object.fromEntries(
      rankingsResult.map((ranking) => [ranking.leagueUuid, ranking]),
    );
    matches = matchesResult ?? undefined;
  }

  return {
    leagueUuids: sortedLeagueUuids,
    teams: teamsResult.items,
    lastResultCap,
    ownedTeamUuids,
    rankingsByLeagueUuid,
    matches,
  };
}

export async function handleLoadMatchesIndexRouteData() {
  const cmsLinkedTeamUuids = await resolveCmsLinkedSamsTeamUuids();
  if (cmsLinkedTeamUuids.length === 0) {
    return { matches: undefined };
  }

  const allMatches = await loadScheduleMatchesForSamsTeamUuids(cmsLinkedTeamUuids);
  const futureMatches = allMatches
    .filter((match) => !isPastProjectionMatch(match))
    .sort((a, b) => (!a.date ? 1 : !b.date ? -1 : dayjs(a.date).isBefore(dayjs(b.date)) ? -1 : 1));

  if (futureMatches.length === 0) {
    return { matches: undefined };
  }

  const matches = parseServerData(
    LeagueMatchesResponseSchema,
    { matches: futureMatches, timestamp: new Date().toISOString() },
    "Failed to parse SAMS matches index response",
  );
  return { matches };
}

export async function handleListSamsClubs() {
  const result = await getAllSamsClubs();
  return {
    items: result.items,
    clubs: result.items,
    lastEvaluatedKey: result.lastEvaluatedKey,
  };
}

export async function handleListSamsTeams() {
  const result = await getAllSamsTeams();
  return {
    items: result.items,
    teams: result.items,
    lastEvaluatedKey: result.lastEvaluatedKey,
  };
}

export async function handleGetSamsRosterByTeamUuid(teamUuid: string) {
  return getSamsRosterByTeamUuid(teamUuid);
}

type ClubLogoInput =
  | { clubUuid: string; clubSlug?: undefined }
  | { clubSlug: string; clubUuid?: undefined };

export async function handleGetClubLogoUrl(data: ClubLogoInput) {
  const club = data.clubUuid
    ? await getSamsClubBySportsclubUuid(data.clubUuid)
    : data.clubSlug
      ? await getSamsClubByNameSlug(data.clubSlug)
      : null;
  return resolveClubLogoUrl(club, MEDIA_CLOUDFRONT_URL());
}

export async function handleGetClubLogoUrlsBySportsclubUuids(sportsclubUuids: string[]) {
  const uniqueUuids = [...new Set(sportsclubUuids.filter((uuid) => uuid.length > 0))];
  const cfUrl = MEDIA_CLOUDFRONT_URL();
  const entries = await Promise.all(
    uniqueUuids.map(async (sportsclubUuid) => {
      const club = await getSamsClubBySportsclubUuid(sportsclubUuid);
      return [sportsclubUuid, resolveClubLogoUrl(club, cfUrl)] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<string, string | null>;
}

/** Prefer the first non-empty logoUrl for teamUuid across ranking team lists. */
export function findTeamLogoUrlInRankingTeams(
  teamUuid: string,
  rankingTeamLists: ReadonlyArray<ReadonlyArray<{ uuid: string; logoUrl?: string }>>,
): string | null {
  for (const teams of rankingTeamLists) {
    for (const team of teams) {
      if (team.uuid === teamUuid && team.logoUrl) {
        return team.logoUrl;
      }
    }
  }
  return null;
}

/**
 * Resolve a team logo URL for live ticker cards.
 *
 * Order:
 * 1. Team logo index (hydrated on ranking sync)
 * 2. Owned-club CDN path via SamsTeam → sportsclub (preserves pre-index own logos)
 * 3. logoUrl already stored on ranking projections for leagues of owned teams
 *
 * Returns null when no projection/index/club data exists (ClubLogo fallback).
 * Upstream image 403/404 for a returned URL is handled in ClubLogo onError.
 */
export async function handleGetTeamLogoUrl(teamUuid: string): Promise<string | null> {
  const indexed = await samsTeamLogoRepository.get(teamUuid);
  if (indexed?.logoUrl) return indexed.logoUrl;

  const ownedTeam = await getSamsTeamByUuid(teamUuid);
  if (ownedTeam?.sportsclubUuid) {
    const clubLogoUrl = await handleGetClubLogoUrl({ clubUuid: ownedTeam.sportsclubUuid });
    if (clubLogoUrl) return clubLogoUrl;
  }

  // Cup/tournament alias UUID → parent league team or club logo.
  const { items: samsTeams } = await getAllSamsTeams();
  const parentTeam = samsTeams.find((team) =>
    (team.aliases ?? []).some((alias) => alias.uuid === teamUuid),
  );
  if (parentTeam) {
    const parentLogo = await samsTeamLogoRepository.get(parentTeam.uuid);
    if (parentLogo?.logoUrl) return parentLogo.logoUrl;
    if (parentTeam.sportsclubUuid) {
      const clubLogoUrl = await handleGetClubLogoUrl({ clubUuid: parentTeam.sportsclubUuid });
      if (clubLogoUrl) return clubLogoUrl;
    }
  }

  return findTeamLogoUrlInOwnedLeagueRankings(teamUuid);
}

async function findTeamLogoUrlInOwnedLeagueRankings(teamUuid: string): Promise<string | null> {
  const seasonUuid = await resolveSyncedSeasonUuid();
  if (!seasonUuid) return null;

  const { items: ownedTeams } = await getAllSamsTeams();
  const leagueUuids = [
    ...new Set(ownedTeams.map((team) => team.leagueUuid).filter((uuid) => uuid.length > 0)),
  ];
  if (leagueUuids.length === 0) return null;

  const projections = await Promise.all(
    leagueUuids.map((leagueUuid) => samsRankingProjectionRepository.get(leagueUuid, seasonUuid)),
  );
  return findTeamLogoUrlInRankingTeams(
    teamUuid,
    projections.map((projection) => projection?.teams ?? []),
  );
}

// ── SAMS Live Ticker proxy ────────────────────────────────────────────────────

const TICKER_URL = "https://backend.sams-ticker.de/live/indoor/tickers/baden";
const TICKER_ORIGIN = "https://baden.sams-ticker.de";
const TICKER_CACHE_TTL_MS = 10_000;

type TickerCacheValue = {
  data: LiveTickerResponse;
};

const tickerCache = createExpiringCache<TickerCacheValue>();

const RawTickerMatchSchema = z
  .object({
    id: z.string(),
    date: z.union([z.string(), z.number()]).optional(),
    time: z.string().optional(),
    teamDescription1: z.string().optional(),
    team1: z.string(),
    teamDescription2: z.string().optional(),
    team2: z.string(),
  })
  .loose();

const RawTickerMatchDaySchema = z
  .object({
    date: z.string().optional(),
    matches: z.array(RawTickerMatchSchema).optional().default([]),
  })
  .loose();

const RawTickerMatchStateSchema = z
  .object({
    started: z.boolean().optional().default(false),
    finished: z.boolean().optional().default(false),
    setPoints: z.object({ team1: z.number(), team2: z.number() }).optional(),
    matchSets: z
      .array(
        z.object({
          setNumber: z.number(),
          setScore: z.object({ team1: z.number(), team2: z.number() }),
        }),
      )
      .optional()
      .default([]),
  })
  .loose();

const RawTickerResponseSchema = z
  .object({
    matchDays: z.array(RawTickerMatchDaySchema).optional().default([]),
    matchStates: z.record(z.string(), RawTickerMatchStateSchema).optional().default({}),
  })
  .loose();

export function buildLiveMatchesFromRaw(raw: z.infer<typeof RawTickerResponseSchema>): LiveMatch[] {
  // Build matchUuid → team metadata map from matchDays
  const matchTeamMap = new Map<
    string,
    {
      team1Uuid: string;
      team2Uuid: string;
      team1Name: string;
      team2Name: string;
      matchDate?: string | number;
      matchTime?: string;
    }
  >();
  for (const day of raw.matchDays) {
    for (const match of day.matches) {
      matchTeamMap.set(match.id, {
        team1Uuid: match.team1,
        team2Uuid: match.team2,
        team1Name: match.teamDescription1 ?? match.team1,
        team2Name: match.teamDescription2 ?? match.team2,
        matchDate: match.date ?? day.date,
        matchTime: match.time,
      });
    }
  }

  const today = dayjs();

  // Only include started matches from today that have team metadata
  const liveMatches: LiveMatch[] = [];
  for (const [matchUuid, state] of Object.entries(raw.matchStates)) {
    if (!state.started) continue;
    const teams = matchTeamMap.get(matchUuid);
    if (!teams) continue;
    if (
      !teams.matchDate ||
      !dayjs(teams.matchDate).isValid() ||
      !dayjs(teams.matchDate).isSame(today, "day")
    )
      continue;
    const startTimeMs = resolveSamsLiveMatchStartTimeMs({
      matchDate: teams.matchDate,
      matchTime: teams.matchTime,
    });
    liveMatches.push({
      matchUuid,
      team1Uuid: teams.team1Uuid,
      team2Uuid: teams.team2Uuid,
      team1Name: teams.team1Name,
      team2Name: teams.team2Name,
      ...(startTimeMs !== undefined ? { startTimeMs } : {}),
      state: {
        started: state.started,
        finished: state.finished,
        setPoints: state.setPoints ?? { team1: 0, team2: 0 },
        matchSets: state.matchSets,
      },
    });
  }
  return liveMatches;
}

/** Clears the in-memory ticker cache. Used by tests to isolate fetch expectations. */
export function clearSamsTickerCacheForTests(): void {
  tickerCache.clear();
}

export async function handleGetSamsTicker() {
  const result = await getOrSetExpiringCacheValue({
    cache: tickerCache,
    keyParts: { resource: "sams-live-ticker" },
    ttlMs: TICKER_CACHE_TTL_MS,
    load: async () => {
      const response = await fetch(TICKER_URL, {
        signal: AbortSignal.timeout(TICKER_FETCH_TIMEOUT_MS),
        headers: {
          Accept: "application/json",
          Origin: TICKER_ORIGIN,
        },
      });

      if (!response.ok) throw new Error(`SAMS ticker returned ${response.status}`);

      const raw = parseServerData(
        RawTickerResponseSchema,
        await response.json(),
        "Failed to parse SAMS ticker response",
      );
      const liveMatches = buildLiveMatchesFromRaw(raw);

      return {
        data: parseServerData(
          LiveTickerResponseSchema,
          {
            liveMatches,
            timestamp: new Date().toISOString(),
          },
          "Failed to parse SAMS live ticker response",
        ),
      };
    },
  });

  return result.data;
}
