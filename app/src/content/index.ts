import { contentImageVariantUrl } from "./images";
import { getLocation, listLocations, type LocationId } from "./locations";
import { getMember, listMembers, listTrainerSlugs, type MemberSlug } from "./members";
import { memberProxyEmail } from "./proxy-email";
import { getSponsor, listSponsors, type SponsorSlug } from "./sponsors";
import { getTeamBySlug, listTeams, type TeamSlug } from "./teams";

export type { LocationId, MemberSlug, SponsorSlug, TeamSlug };
export { listTrainerSlugs, memberProxyEmail };

/** Public member shape returned by server functions / UI. */
export type PublicMember = {
  id: MemberSlug;
  slug: MemberSlug;
  name: string;
  roleTitle?: string;
  isTrainer: boolean;
  avatarSrc?: string;
  proxyEmail: string;
};

/** Public team shape — `trainerIds` / `pointOfContactIds` are member slugs. */
export type PublicTeam = {
  id: TeamSlug;
  slug: TeamSlug;
  name: string;
  description?: string;
  sbvvTeamId?: string;
  ageGroup?: string;
  gender: "male" | "female" | "mixed";
  league?: string;
  trainerIds: MemberSlug[];
  pointOfContactIds: MemberSlug[];
  pictureSrcs: string[];
  trainingSchedules: Array<{
    days: number[];
    startTime: string;
    endTime: string;
    locationId: LocationId;
  }>;
};

export type PublicLocation = {
  id: LocationId;
  name: string;
  description?: string;
  street: string;
  postal: string;
  city: string;
};

export type PublicSponsor = {
  id: SponsorSlug;
  slug: SponsorSlug;
  name: string;
  description?: string;
  websiteUrl?: string;
  logoSrc?: string;
  expiresAt?: string;
};

function toPublicMember(
  member: ReturnType<typeof listMembers>[number],
  cdkEnvironment?: string,
  branchName?: string,
): PublicMember {
  return {
    id: member.slug,
    slug: member.slug,
    name: member.name,
    ...(member.roleTitle !== undefined ? { roleTitle: member.roleTitle } : {}),
    isTrainer: member.isTrainer,
    ...(member.avatar ? { avatarSrc: contentImageVariantUrl("members", member.avatar) } : {}),
    proxyEmail: memberProxyEmail(member.slug, cdkEnvironment, branchName),
  };
}

function toPublicTeam(team: ReturnType<typeof listTeams>[number]): PublicTeam {
  return {
    id: team.slug,
    slug: team.slug,
    name: team.name,
    ...(team.description !== undefined ? { description: team.description } : {}),
    ...(team.sbvvTeamId !== undefined ? { sbvvTeamId: team.sbvvTeamId } : {}),
    ...(team.ageGroup !== undefined ? { ageGroup: team.ageGroup } : {}),
    gender: team.gender,
    ...(team.league !== undefined ? { league: team.league } : {}),
    trainerIds: [...team.trainerSlugs],
    pointOfContactIds: [...team.pointOfContactSlugs],
    pictureSrcs: team.pictures.map((filename) => contentImageVariantUrl("teams", filename)),
    trainingSchedules: team.trainingSchedules.map((schedule) => ({
      days: [...schedule.days],
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      locationId: schedule.locationId,
    })),
  };
}

function toPublicLocation(location: ReturnType<typeof listLocations>[number]): PublicLocation {
  return {
    id: location.id,
    name: location.name,
    ...(location.description !== undefined ? { description: location.description } : {}),
    street: location.street,
    postal: location.postal,
    city: location.city,
  };
}

function toPublicSponsor(sponsor: ReturnType<typeof listSponsors>[number]): PublicSponsor {
  return {
    id: sponsor.slug,
    slug: sponsor.slug,
    name: sponsor.name,
    ...(sponsor.description !== undefined ? { description: sponsor.description } : {}),
    ...(sponsor.websiteUrl !== undefined ? { websiteUrl: sponsor.websiteUrl } : {}),
    ...(sponsor.logo ? { logoSrc: contentImageVariantUrl("sponsors", sponsor.logo) } : {}),
    ...(sponsor.expiresAt !== undefined ? { expiresAt: sponsor.expiresAt } : {}),
  };
}

export function getPublicMembers(options?: { cdkEnvironment?: string; branchName?: string }): {
  items: PublicMember[];
} {
  return {
    items: listMembers().map((member) =>
      toPublicMember(member, options?.cdkEnvironment, options?.branchName),
    ),
  };
}

export function getPublicTrainers(options?: { cdkEnvironment?: string; branchName?: string }): {
  items: PublicMember[];
} {
  return {
    items: listMembers()
      .filter((member) => member.isTrainer)
      .map((member) => toPublicMember(member, options?.cdkEnvironment, options?.branchName)),
  };
}

export function getPublicMember(
  slug: string,
  options?: { cdkEnvironment?: string; branchName?: string },
): PublicMember | null {
  const member = getMember(slug);
  if (!member) return null;
  return toPublicMember(member, options?.cdkEnvironment, options?.branchName);
}

export function getPublicTeams(): { items: PublicTeam[] } {
  return { items: listTeams().map(toPublicTeam) };
}

export function getPublicTeamBySlug(slug: string): PublicTeam | null {
  const team = getTeamBySlug(slug);
  if (!team) return null;
  return toPublicTeam(team);
}

export function getPublicLocations(): { items: PublicLocation[] } {
  return { items: listLocations().map(toPublicLocation) };
}

export function getPublicLocation(id: string): PublicLocation | null {
  const location = getLocation(id);
  if (!location) return null;
  return toPublicLocation(location);
}

export function getPublicSponsors(now?: Date): { items: PublicSponsor[] } {
  return { items: listSponsors(now).map(toPublicSponsor) };
}

export function getPublicSponsor(slug: string): PublicSponsor | null {
  const sponsor = getSponsor(slug);
  if (!sponsor) return null;
  return toPublicSponsor(sponsor);
}
