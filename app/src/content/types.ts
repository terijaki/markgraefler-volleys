/** Shared content types for git-managed club data. */

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type TrainingSchedule<LocationId extends string = string> = {
  days: readonly Weekday[];
  startTime: string;
  endTime: string;
  locationId: LocationId;
};

export type LocationRecord = {
  name: string;
  street: string;
  postal: string;
  city: string;
  description?: string;
};

export type MemberRecord = {
  name: string;
  roleTitle?: string;
  isTrainer: boolean;
  /** Source filename under `app/content-assets/members/` (optional). */
  avatar?: string;
};

export type TeamRecord<MemberSlug extends string = string, LocationId extends string = string> = {
  name: string;
  gender: "male" | "female" | "mixed";
  league?: string;
  description?: string;
  sbvvTeamId?: string;
  ageGroup?: string;
  trainerSlugs: readonly MemberSlug[];
  pointOfContactSlugs: readonly MemberSlug[];
  /** Source filenames under `app/content-assets/teams/` (optional). */
  pictures: readonly string[];
  trainingSchedules: readonly TrainingSchedule<LocationId>[];
};

export type SponsorRecord = {
  name: string;
  description?: string;
  websiteUrl?: string;
  /** Source filename under `app/content-assets/sponsors/` (optional). */
  logo?: string;
  /** ISO date (YYYY-MM-DD or full ISO). Expired sponsors are filtered at request time. */
  expiresAt?: string;
};
