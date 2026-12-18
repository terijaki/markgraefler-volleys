import type { RankingResponse } from "@/lambda/sams/types";

export type TeamRankingSection = "hidden" | "table" | "unavailable";

export function resolveTeamRankingSection(input: {
  leagueUuid?: string;
  rankingsLoadFailed: boolean;
  ranking?: RankingResponse;
}): TeamRankingSection {
  if (!input.leagueUuid) {
    return "hidden";
  }
  if (input.rankingsLoadFailed || !input.ranking) {
    return "unavailable";
  }
  return "table";
}
