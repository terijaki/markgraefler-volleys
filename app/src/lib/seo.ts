import { Club, Instagram } from "@project.config";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";
import type { LeagueMatch } from "@/lambda/sams/types";
import { getOwnedSamsTeamUuids, type TeamLike } from "@/utils/sams";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

export const SITE_DESCRIPTION =
  "Markgräfler Volleys — Spielgemeinschaft von TV Staufen und VC Müllheim im Hallenvolleyball. Herrenmannschaften, Spielpläne, Tabellen, Trainingszeiten und Probetraining.";

const DEFAULT_IMAGE = `${Club.url}/assets/logos/logo-366273-500.png`;

export const PUBLIC_SITE_PATHS = [
  "/",
  "/teams",
  "/matches",
  "/tabelle",
  "/live",
  "/member",
  "/impressum",
  "/datenschutz",
] as const;

export function absoluteUrl(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${Club.url}${path === "/" ? "" : path}`;
}

export function pageTitle(pageTitle: string): string {
  return pageTitle === Club.name ? Club.name : `${pageTitle} | ${Club.name}`;
}

type PageHeadOptions = {
  title: string;
  description: string;
  pathname: string;
  scripts?: Array<{ type: string; children: string }>;
};

/** Per-route document metadata (title, description, canonical, Open Graph). */
export function buildPageHead({ title, description, pathname, scripts }: PageHeadOptions) {
  const canonical = absoluteUrl(pathname);
  const documentTitle = pageTitle(title);

  return {
    meta: [
      { title: documentTitle },
      { name: "description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:title", content: documentTitle },
      { property: "og:description", content: description },
      { property: "og:image", content: DEFAULT_IMAGE },
      { property: "og:url", content: canonical },
      { property: "og:site_name", content: Club.name },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: documentTitle },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: DEFAULT_IMAGE },
    ],
    links: [{ rel: "canonical", href: canonical }],
    ...(scripts?.length ? { scripts } : {}),
  };
}

export function buildSportsOrganizationJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "SportsOrganization",
    name: Club.name,
    url: Club.url,
    logo: DEFAULT_IMAGE,
    email: Club.email,
    address: {
      "@type": "PostalAddress",
      addressLocality: Club.city,
      postalCode: String(Club.postalCode),
      addressCountry: "DE",
    },
    sameAs: [`https://www.instagram.com/${Instagram.mainAccount}`],
    memberOf: [
      { "@type": "SportsOrganization", name: "TV Staufen", url: "https://volleyball.tvstaufen.de" },
      { "@type": "SportsOrganization", name: "VC Müllheim", url: "https://www.vcmuellheim.de" },
    ],
  };
}

export function sportsOrganizationHeadScript(): { type: string; children: string } {
  return {
    type: "application/ld+json",
    children: JSON.stringify(buildSportsOrganizationJsonLd()),
  };
}

function matchStartIso(match: LeagueMatch): string | null {
  if (!match.date || !match.time) return null;
  const start = dayjs.tz(`${match.date} ${match.time}`, "YYYY-MM-DD HH:mm", "Europe/Berlin");
  if (!start.isValid()) return null;
  return start.toISOString();
}

/** Upcoming home league matches as SportsEvent JSON-LD (public schedule data only). */
function formatMatchLocation(match: LeagueMatch): string {
  const locationName = match.location?.name;
  const addr = match.location?.address;
  const addressText =
    typeof addr === "string"
      ? addr
      : addr
        ? [addr.street, addr.postcode, addr.city].filter(Boolean).join(", ")
        : "";
  return [locationName, addressText].filter(Boolean).join(", ");
}

export function buildHomeSportsEventScripts(
  matches: LeagueMatch[] | undefined,
  samsTeams: readonly TeamLike[] | undefined,
  limit = 8,
): Array<{ type: string; children: string }> {
  if (!matches?.length || !samsTeams?.length) return [];

  const ourTeamUuids = getOwnedSamsTeamUuids(samsTeams);
  const now = dayjs();
  const events: Array<{ type: string; children: string }> = [];

  for (const match of matches) {
    if (events.length >= limit) break;
    if (match.results?.winner) continue;
    const hostUuid = typeof match.host === "string" ? match.host : null;
    if (!hostUuid || !ourTeamUuids.has(hostUuid)) continue;

    const startDate = matchStartIso(match);
    if (!startDate || dayjs(startDate).isBefore(now)) continue;

    const team1 = match._embedded?.team1?.name;
    const team2 = match._embedded?.team2?.name;
    const summary = team1 && team2 ? `${team1} vs ${team2}` : "Volleyball-Heimspiel";

    const locationParts = formatMatchLocation(match);
    const locationName = match.location?.name;

    const event: Record<string, unknown> = {
      "@context": "https://schema.org",
      "@type": "SportsEvent",
      name: summary,
      startDate,
      eventStatus: "https://schema.org/EventScheduled",
      sport: "Volleyball",
      organizer: {
        "@type": "SportsOrganization",
        name: Club.name,
        url: Club.url,
      },
      location: locationParts
        ? {
            "@type": "Place",
            name: locationName ?? "Sporthalle",
            address: locationParts,
          }
        : {
            "@type": "Place",
            name: "Sporthalle",
          },
    };

    events.push({
      type: "application/ld+json",
      children: JSON.stringify(event),
    });
  }

  return events;
}

export function buildSitemapXml(urls: string[]): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const loc of urls) {
    lines.push("  <url>");
    lines.push(`    <loc>${escapeXml(loc)}</loc>`);
    lines.push("  </url>");
  }
  lines.push("</urlset>");
  return `${lines.join("\n")}\n`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export const ROBOTS_TXT = `User-agent: *
Allow: /

Sitemap: ${Club.url}/sitemap.xml
`;

export function buildLlmsTxt(teamNames: string[]): string {
  const teamLines = teamNames.length
    ? teamNames.map((name) => `- ${name}`).join("\n")
    : "- Herrenmannschaften der Spielgemeinschaft";

  return `# Markgräfler Volleys

> Spielgemeinschaft von TV Staufen und VC Müllheim im Hallenvolleyball (Südbadischer Volleyball-Verband).

## Über uns

Die Markgräfler Volleys bündeln die Herrenmannschaften von VC Müllheim und TV Staufen unter einem Dach. Auf der Website finden sich Mannschaften, Spielpläne, Tabellen, Ergebnisse und Trainingszeiten.

## Mannschaften

${teamLines}

Probetraining: Trainer oder Ansprechperson der jeweiligen Mannschaft kontaktieren — Übersicht unter ${Club.url}/teams .

## Wichtige Seiten

- Startseite: ${Club.url}/
- Mannschaften: ${Club.url}/teams
- Spielplan: ${Club.url}/matches
- Tabellen: ${Club.url}/tabelle
- Live: ${Club.url}/live
- Funktionäre: ${Club.url}/member
- Impressum: ${Club.url}/impressum
- Datenschutz: ${Club.url}/datenschutz
- Vereinskalender (ICS): ${Club.url}/ics/all.ics

## Kontakt

Öffentliche Vereinsadresse: ${Club.email}

## Partnervereine

- VC Müllheim: https://www.vcmuellheim.de
- TV Staufen: https://volleyball.tvstaufen.de

## Social

- Instagram: https://www.instagram.com/${Instagram.mainAccount}
`;
}
