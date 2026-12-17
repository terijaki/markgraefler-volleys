import { SamsClubEntity } from "./sams/club";
import { SamsRosterEntity } from "./sams/roster";
import { SamsTeamEntity } from "./sams/team";
import { SamsTeamLogoEntity } from "./sams/team-logo";

export { SamsClubEntity, SamsRosterEntity, SamsTeamEntity, SamsTeamLogoEntity };

export const SamsEntities = {
  club: SamsClubEntity,
  team: SamsTeamEntity,
  teamLogo: SamsTeamLogoEntity,
  roster: SamsRosterEntity,
} as const;

export type SamsEntityName = keyof typeof SamsEntities;
