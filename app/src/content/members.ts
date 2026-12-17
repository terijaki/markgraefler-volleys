import type { MemberRecord } from "./types";

export const members = {
  "bjoern.kohnen": {
    name: "Björn Kohnen",
    roleTitle: "Vorstand VC Müllheim",
    isTrainer: false,
    avatar: "bjoern.kohnen.png",
  },
  "sophia.erschig": {
    name: "Sophia Erschig",
    roleTitle: "Abteilungsleitung TV Staufen",
    isTrainer: true,
  },
  "marko.bogicevic": {
    name: "Marko Bogičević",
    isTrainer: true,
    avatar: "marko.bogicevic.jpg",
  },
  "thomas.seywald": {
    name: "Thomas Seywald",
    isTrainer: true,
    avatar: "thomas.seywald.jpg",
  },
  "milos.medic": {
    name: "Miloš Medic",
    isTrainer: true,
  },
} as const satisfies Record<string, MemberRecord>;

export type MemberSlug = keyof typeof members;

export function listMembers(): Array<{ slug: MemberSlug } & MemberRecord> {
  return (Object.keys(members) as MemberSlug[]).map((slug) => ({
    slug,
    ...members[slug],
  }));
}

export function listTrainerSlugs(): MemberSlug[] {
  return (Object.keys(members) as MemberSlug[]).filter((slug) => members[slug].isTrainer);
}

export function getMember(slug: string): ({ slug: MemberSlug } & MemberRecord) | null {
  if (!Object.hasOwn(members, slug)) return null;
  const memberSlug = slug as MemberSlug;
  return { slug: memberSlug, ...members[memberSlug] };
}
