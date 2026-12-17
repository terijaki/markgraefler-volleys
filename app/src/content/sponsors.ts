import type { SponsorRecord } from "./types";

export const sponsors = {
  "spielzeit-ninja": {
    name: "Spielzeit Ninja",
    description: "Koordination von Trainingseinheiten und Spieltagen",
    websiteUrl: "https://spielzeit.ninja",
    logo: "spielzeit-ninja.png",
  },
} as const satisfies Record<string, SponsorRecord>;

export type SponsorSlug = keyof typeof sponsors;

export type Sponsor = { slug: SponsorSlug } & SponsorRecord;

function asSponsorRecord(slug: SponsorSlug): SponsorRecord {
  return sponsors[slug] as SponsorRecord;
}

function isExpired(expiresAt: string | undefined, now: Date): boolean {
  if (!expiresAt) return false;
  const expiry = new Date(expiresAt);
  if (Number.isNaN(expiry.getTime())) return false;
  return expiry.getTime() <= now.getTime();
}

export function listSponsors(now: Date = new Date()): Sponsor[] {
  return (Object.keys(sponsors) as SponsorSlug[])
    .map((slug) => ({ slug, ...asSponsorRecord(slug) }))
    .filter((sponsor) => !isExpired(sponsor.expiresAt, now));
}

export function getSponsor(slug: string): Sponsor | null {
  if (!Object.hasOwn(sponsors, slug)) return null;
  const sponsorSlug = slug as SponsorSlug;
  const sponsor = { slug: sponsorSlug, ...asSponsorRecord(sponsorSlug) };
  if (isExpired(sponsor.expiresAt, new Date())) return null;
  return sponsor;
}
