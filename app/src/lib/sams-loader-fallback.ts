import { listSamsTeamsFn } from "@webapp/server/functions/sams";

type SamsTeamsList = Awaited<ReturnType<typeof listSamsTeamsFn>>;

const EMPTY_SAMS_TEAMS: SamsTeamsList = { items: [], teams: [], lastEvaluatedKey: undefined };

/** Load SAMS teams for SSR; degrade to empty when DynamoDB or sync data is unavailable. */
export async function tryListSamsTeamsForRoute(): Promise<SamsTeamsList> {
  try {
    return await listSamsTeamsFn();
  } catch (error) {
    console.warn("SAMS teams unavailable for route loader", {
      error: error instanceof Error ? error.message : String(error),
    });
    return EMPTY_SAMS_TEAMS;
  }
}
