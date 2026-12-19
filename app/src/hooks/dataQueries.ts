/**
 * Custom hooks for data fetching — replaces tRPC hooks and SAMS URL-based hooks.
 * Uses server functions with React Query under the hood.
 */

import { useQuery } from "@tanstack/react-query";
import type {
  LeagueMatchesResponse,
  LiveTickerResponse,
  RankingResponse,
} from "@/lambda/sams/types";
import { listLocationsFn } from "../server/functions/locations";
import { listMembersFn } from "../server/functions/members";

// Server functions
import {
  getClubLogoUrlFn,
  getClubLogoUrlsBySportsclubUuidsFn,
  getSamsMatchesFn,
  getSamsRankingByLeagueUuidFn,
  getSamsRosterByTeamUuidFn,
  getSamsTickerFn,
  getTeamLogoUrlFn,
  listSamsTeamsFn,
} from "../server/functions/sams";
import { listSponsorsFn } from "../server/functions/sponsors";
import { getTeamBySlugFn, listTeamsFn } from "../server/functions/teams";

// ============================================================================
// Teams
// ============================================================================

export const useTeams = () => {
  return useQuery({
    queryKey: ["teams"],
    queryFn: () => listTeamsFn(),
  });
};

export const useTeamBySlug = (slug: string) => {
  return useQuery({
    queryKey: ["teams", "slug", slug],
    queryFn: () => getTeamBySlugFn({ data: { slug } }),
    enabled: !!slug,
  });
};

// ============================================================================
// Members
// ============================================================================

export const useMembers = () => {
  return useQuery({
    queryKey: ["members"],
    queryFn: () => listMembersFn(),
  });
};

// ============================================================================
// Sponsors
// ============================================================================

export const useSponsors = () => {
  return useQuery({
    queryKey: ["sponsors"],
    queryFn: () => listSponsorsFn(),
  });
};

// ============================================================================
// Locations
// ============================================================================

export const useLocations = () => {
  return useQuery({
    queryKey: ["locations"],
    queryFn: () => listLocationsFn(),
  });
};

// ============================================================================
// SAMS
// ============================================================================

export const LIVE_TICKER_REFETCH_MS = 10_000;
export const LIVE_TICKER_STALE_MS = 9_000;

export type SamsTeamsQueryData = Awaited<ReturnType<typeof listSamsTeamsFn>>;

export function samsTeamsQueryOptions(options?: {
  initialData?: SamsTeamsQueryData;
  initialDataUpdatedAt?: number;
  enabled?: boolean;
}) {
  return {
    queryKey: ["samsTeams"] as const,
    queryFn: () => listSamsTeamsFn(),
    initialData: options?.initialData,
    initialDataUpdatedAt: options?.initialDataUpdatedAt,
    enabled: options?.enabled,
  };
}

export const useSamsTeams = (options?: {
  initialData?: SamsTeamsQueryData;
  initialDataUpdatedAt?: number;
  enabled?: boolean;
}) => {
  return useQuery(samsTeamsQueryOptions(options));
};

export const useSamsRoster = (teamUuid?: string) => {
  return useQuery({
    queryKey: ["samsRoster", teamUuid],
    queryFn: () => {
      if (!teamUuid) {
        throw new Error("teamUuid is required");
      }
      return getSamsRosterByTeamUuidFn({ data: teamUuid });
    },
    enabled: !!teamUuid,
  });
};

export const useClubLogoUrl = ({
  clubUuid,
  clubSlug,
}: {
  clubUuid?: string;
  clubSlug?: string;
}) => {
  const identifier = clubUuid || clubSlug;
  return useQuery({
    queryKey: ["clubLogoUrl", clubUuid ?? clubSlug],
    queryFn: () => {
      if (clubUuid) return getClubLogoUrlFn({ data: { clubUuid } });
      if (clubSlug) return getClubLogoUrlFn({ data: { clubSlug } });
      throw new Error("Either clubUuid or clubSlug is required");
    },
    enabled: !!identifier,
  });
};

export const useTeamLogoUrl = (teamUuid?: string) => {
  return useQuery({
    queryKey: ["teamLogoUrl", teamUuid],
    queryFn: () => {
      if (!teamUuid) {
        throw new Error("teamUuid is required");
      }
      return getTeamLogoUrlFn({ data: { teamUuid } });
    },
    enabled: !!teamUuid,
  });
};

export const useClubLogoUrlsBySportsclubUuids = (sportsclubUuids: string[]) => {
  return useQuery({
    queryKey: ["clubLogoUrls", "sportsclubUuid", sportsclubUuids],
    queryFn: () => getClubLogoUrlsBySportsclubUuidsFn({ data: { sportsclubUuids } }),
    enabled: sportsclubUuids.length > 0,
  });
};

export const samsRankingQuery = (
  leagueUuid: string,
  options?: { initialData?: RankingResponse; initialDataUpdatedAt?: number },
) => ({
  queryKey: ["samsRanking", leagueUuid] as const,
  queryFn: () => getSamsRankingByLeagueUuidFn({ data: leagueUuid }),
  enabled: !!leagueUuid,
  staleTime: 1000 * 60 * 10,
  retry: 1 as const,
  placeholderData: (previousData: RankingResponse | undefined) => previousData,
  refetchOnWindowFocus: false as const,
  initialData: options?.initialData,
  initialDataUpdatedAt: options?.initialDataUpdatedAt,
});

export const useSamsMatches = ({
  league,
  season,
  sportsclub,
  team,
  limit,
  range,
  initialData,
  initialDataUpdatedAt,
}: {
  league?: string;
  season?: string;
  sportsclub?: string;
  team?: string;
  limit?: number;
  range?: "past" | "future";
  initialData?: LeagueMatchesResponse;
  initialDataUpdatedAt?: number;
} = {}) => {
  return useQuery({
    queryKey: ["samsMatches", league, season, sportsclub, team, limit, range],
    queryFn: () => getSamsMatchesFn({ data: { league, season, sportsclub, team, limit, range } }),
    retry: 1,
    staleTime: 1000 * 60 * 2,
    placeholderData: (previousData) => previousData,
    refetchOnWindowFocus: false,
    initialData,
    initialDataUpdatedAt,
  });
};

export function liveTickerQueryOptions(options?: {
  initialData?: LiveTickerResponse;
  initialDataUpdatedAt?: number;
}) {
  return {
    queryKey: ["samsLiveTicker"] as const,
    queryFn: () => getSamsTickerFn(),
    refetchInterval: LIVE_TICKER_REFETCH_MS,
    staleTime: LIVE_TICKER_STALE_MS,
    initialData: options?.initialData,
    initialDataUpdatedAt: options?.initialDataUpdatedAt,
  };
}

export const useLiveTicker = (options?: {
  initialData?: LiveTickerResponse;
  initialDataUpdatedAt?: number;
}) => {
  return useQuery(liveTickerQueryOptions(options));
};
