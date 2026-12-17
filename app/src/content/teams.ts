import type { LocationId } from "./locations";
import type { MemberSlug } from "./members";
import type { TeamRecord } from "./types";

export const teams = {
  herren1: {
    name: "Herren 1",
    gender: "male",
    league: "Verbandsliga",
    sbvvTeamId: "b8c88818-7e84-4485-9cb8-55f873ccc5c5",
    trainerSlugs: ["marko.bogicevic", "thomas.seywald"],
    pointOfContactSlugs: [],
    pictures: [],
    trainingSchedules: [
      {
        days: [0, 3],
        startTime: "20:00",
        endTime: "22:00",
        locationId: "sporthalle-ii-muellheim",
      },
    ],
  },
  herren2: {
    name: "Herren 2",
    gender: "male",
    league: "Bezirksliga",
    sbvvTeamId: "915df2cc-4424-4888-be7c-ae94e5be9cab",
    trainerSlugs: ["sophia.erschig"],
    pointOfContactSlugs: [],
    pictures: [],
    trainingSchedules: [
      {
        days: [0],
        startTime: "18:30",
        endTime: "20:00",
        locationId: "kreissporthalle-staufen",
      },
      {
        days: [2],
        startTime: "18:00",
        endTime: "20:00",
        locationId: "kreissporthalle-staufen",
      },
    ],
  },
  herren3: {
    name: "Herren 3",
    gender: "male",
    league: "Bezirksklasse",
    sbvvTeamId: "44e4cc4f-cbdd-4ebc-b352-4f96b0e116bd",
    trainerSlugs: ["milos.medic"],
    pointOfContactSlugs: [],
    pictures: [],
    trainingSchedules: [
      {
        days: [0, 4],
        startTime: "17:00",
        endTime: "18:30",
        locationId: "kreissporthalle-staufen",
      },
    ],
  },
} as const satisfies Record<string, TeamRecord<MemberSlug, LocationId>>;

export type TeamSlug = keyof typeof teams;

export type Team = { slug: TeamSlug } & TeamRecord<MemberSlug, LocationId>;

export function listTeams(): Team[] {
  return (Object.keys(teams) as TeamSlug[]).map((slug) => ({
    slug,
    ...(teams[slug] as TeamRecord<MemberSlug, LocationId>),
  }));
}

export function getTeamBySlug(slug: string): Team | null {
  if (!Object.hasOwn(teams, slug)) return null;
  const teamSlug = slug as TeamSlug;
  return {
    slug: teamSlug,
    ...(teams[teamSlug] as TeamRecord<MemberSlug, LocationId>),
  };
}
