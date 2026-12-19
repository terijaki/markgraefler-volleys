import { SAMS } from "@project.config";
import { slugify } from "./slugify";

type NullableString = string | null | undefined;

type ClubLike = {
  nameSlug?: NullableString;
  sportsclubUuid?: NullableString;
};

type TeamAliasLike = {
  uuid?: NullableString;
  seasonUuid?: NullableString;
  competitionUuid?: NullableString;
};

export type TeamLike = {
  uuid?: NullableString;
  sportsclubUuid?: NullableString;
  aliases?: readonly TeamAliasLike[];
};

type SyncedSeasonTeamLike = {
  seasonUuid?: NullableString;
  sportsclubUuid?: NullableString;
  updatedAt?: NullableString;
};

function compareIsoTimestampsDesc(left?: NullableString, right?: NullableString): number {
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return right.localeCompare(left);
}

/**
 * Season UUID from synced teams in DynamoDB (provider `clubSeasonTeamsUpdated` projections).
 * Stale teams from prior seasons are only removed when the provider sends a new team list;
 * until then, row counts per season can lie. Prefer the season whose teams were synced most recently.
 */
export function resolveSyncedSeasonUuidFromTeams<
  T extends Pick<SyncedSeasonTeamLike, "seasonUuid" | "updatedAt">,
>(
  teams: readonly T[],
  options?: {
    onDisagreement?: (seasonUuids: readonly string[]) => void;
    currentSeasonUuid?: string;
  },
): string | undefined {
  const teamsWithSeason = teams.filter(
    (team): team is T & { seasonUuid: string } => !!team.seasonUuid,
  );
  if (teamsWithSeason.length === 0) return undefined;

  const distinctSeasons = [...new Set(teamsWithSeason.map((team) => team.seasonUuid))];
  if (distinctSeasons.length > 1) {
    options?.onDisagreement?.(distinctSeasons);
  }

  if (options?.currentSeasonUuid) {
    const hasCurrentSeasonTeam = teamsWithSeason.some(
      (team) => team.seasonUuid === options.currentSeasonUuid,
    );
    if (hasCurrentSeasonTeam) return options.currentSeasonUuid;
  }

  const newestUpdateBySeason = new Map<string, string>();
  for (const team of teamsWithSeason) {
    if (!team.updatedAt) continue;
    const previous = newestUpdateBySeason.get(team.seasonUuid) ?? "";
    if (team.updatedAt > previous) {
      newestUpdateBySeason.set(team.seasonUuid, team.updatedAt);
    }
  }

  let bestSeason: string | undefined;
  let bestUpdatedAt = "";
  for (const [seasonUuid, updatedAt] of newestUpdateBySeason) {
    if (updatedAt > bestUpdatedAt) {
      bestUpdatedAt = updatedAt;
      bestSeason = seasonUuid;
    }
  }
  if (bestSeason) return bestSeason;

  // Teams without updatedAt: fall back to newest row we can compare.
  const fallback = [...teamsWithSeason].sort((left, right) =>
    compareIsoTimestampsDesc(left.updatedAt, right.updatedAt),
  )[0];
  return fallback?.seasonUuid;
}

export function pickSyncedSeasonUuid(
  teams: readonly SyncedSeasonTeamLike[],
  preferredSportsclubUuids: readonly string[] = [],
  options?: {
    onDisagreement?: (seasonUuids: readonly string[]) => void;
    currentSeasonUuid?: string;
  },
): string | undefined {
  if (preferredSportsclubUuids.length > 0) {
    const preferred = new Set(preferredSportsclubUuids);
    const scopedTeams = teams.filter(
      (team) => team.sportsclubUuid && preferred.has(team.sportsclubUuid),
    );
    return resolveSyncedSeasonUuidFromTeams(scopedTeams, options);
  }
  return resolveSyncedSeasonUuidFromTeams(teams, options);
}

type MatchLike = {
  uuid?: NullableString;
};

export const SAMS_TARGET_CLUB_NAMES = SAMS.targetClubs.map(({ name }) => name);

export const SAMS_TARGET_CLUB_SLUGS = SAMS_TARGET_CLUB_NAMES.map((name) => slugify(name));

const samsTargetClubSlugSet = new Set<string>(SAMS_TARGET_CLUB_SLUGS);

export function isConfiguredSamsClubSlug(nameSlug: NullableString): boolean {
  return !!nameSlug && samsTargetClubSlugSet.has(nameSlug);
}

export function resolveConfiguredSamsSportsclubUuids<T extends ClubLike>(
  clubs: readonly T[],
): string[] {
  const sportsclubUuids = new Set<string>();

  for (const club of clubs) {
    if (!club.sportsclubUuid || !isConfiguredSamsClubSlug(club.nameSlug)) continue;
    sportsclubUuids.add(club.sportsclubUuid);
  }

  return [...sportsclubUuids].sort((left, right) => left.localeCompare(right));
}

export function shouldResolveDefaultSamsSportsclubs(filters: {
  league?: NullableString;
  sportsclub?: NullableString;
  team?: NullableString;
}): boolean {
  // Team and league filters are applied after loading club schedule projections.
  // Only an explicit sportsclub filter replaces the configured default clubs.
  return !filters.sportsclub;
}

/**
 * Owned SAMS team UUIDs including seasonal cup/tournament aliases.
 * Cup matches in the live ticker and schedules use alias UUIDs on match sides.
 */
export function getOwnedSamsTeamUuids<T extends TeamLike>(teams: readonly T[]): Set<string> {
  const teamUuids = new Set<string>();

  for (const team of teams) {
    if (team.uuid) teamUuids.add(team.uuid);
    for (const alias of team.aliases ?? []) {
      if (alias.uuid) teamUuids.add(alias.uuid);
    }
  }

  return teamUuids;
}

/**
 * Expands a team UUID filter to include the parent league team and its seasonal aliases.
 * Accepts either a parent UUID or an alias UUID as the seed.
 */
export function expandSamsTeamUuidFilter(
  teamUuid: string,
  teams: readonly TeamLike[],
): Set<string> {
  const expanded = new Set<string>([teamUuid]);

  for (const team of teams) {
    const aliasUuids = (team.aliases ?? [])
      .map((alias) => alias.uuid)
      .filter((uuid): uuid is string => !!uuid);
    const isParent = team.uuid === teamUuid;
    const isAlias = aliasUuids.includes(teamUuid);
    if (!isParent && !isAlias) continue;

    if (team.uuid) expanded.add(team.uuid);
    for (const aliasUuid of aliasUuids) {
      expanded.add(aliasUuid);
    }
    break;
  }

  return expanded;
}

/**
 * True when a result belongs to the highlighted team (including seasonal aliases)
 * or, when no highlight is set, to any owned club team.
 */
export function isHighlightedSamsTeamWin(
  winnerUuid: NullableString,
  args: {
    highlightTeamUuid?: string;
    ownedTeamUuids: ReadonlySet<string>;
    teams: readonly TeamLike[];
  },
): boolean {
  if (!winnerUuid) return false;
  if (args.highlightTeamUuid) {
    return expandSamsTeamUuidFilter(args.highlightTeamUuid, args.teams).has(winnerUuid);
  }
  return args.ownedTeamUuids.has(winnerUuid);
}

/** Series / competition label for schedule rows and iCal descriptions. */
export function resolveSamsMatchSeriesLabel(match: {
  competitionName?: NullableString;
  leagueName?: NullableString;
}): string | undefined {
  const competitionName = match.competitionName?.trim();
  if (competitionName) return competitionName;
  const leagueName = match.leagueName?.trim();
  if (leagueName) return leagueName;
  return undefined;
}

export function getOwnedSamsSportsclubUuids<T extends TeamLike>(teams: readonly T[]): Set<string> {
  const sportsclubUuids = new Set<string>();

  for (const team of teams) {
    if (team.sportsclubUuid) sportsclubUuids.add(team.sportsclubUuid);
  }

  return sportsclubUuids;
}

export function dedupeSamsMatchesByUuid<T extends MatchLike>(matches: readonly T[]): T[] {
  const seenUuids = new Set<string>();
  const dedupedMatches: T[] = [];

  for (const match of matches) {
    if (!match.uuid) {
      dedupedMatches.push(match);
      continue;
    }

    if (seenUuids.has(match.uuid)) continue;

    seenUuids.add(match.uuid);
    dedupedMatches.push(match);
  }

  return dedupedMatches;
}
