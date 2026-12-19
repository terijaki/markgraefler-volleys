import { list } from "dynamodb-toolbox/schema/list";
import { map } from "dynamodb-toolbox/schema/map";
import { string } from "dynamodb-toolbox/schema/string";

/** Toolbox schema matching samsTeamSeasonalAliasSchema in lib/db/schemas.ts */
export const samsTeamSeasonalAliasToolboxSchema = map({
  uuid: string(),
  seasonUuid: string(),
  competitionUuid: string().optional(),
});

export const samsTeamSeasonalAliasesToolboxSchema = list(samsTeamSeasonalAliasToolboxSchema);
