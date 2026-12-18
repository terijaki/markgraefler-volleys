import { describe, expect, it } from "vite-plus/test";
import { Club } from "@project.config";
import {
  buildHomeSportsEventScripts,
  buildLlmsTxt,
  buildPageHead,
  buildSportsOrganizationJsonLd,
  buildSitemapXml,
  pageTitle,
  ROBOTS_TXT,
  SITE_DESCRIPTION,
} from "./seo";
import { buildPublicSitemapUrls } from "./public-sitemap";

describe("pageTitle", () => {
  it("uses club name alone on the homepage title", () => {
    expect(pageTitle(Club.name)).toBe(Club.name);
  });

  it("suffixes other pages with the club name", () => {
    expect(pageTitle("Spielplan")).toBe(`Spielplan | ${Club.name}`);
  });
});

describe("buildPageHead", () => {
  it("emits a single title meta entry and canonical link", () => {
    const head = buildPageHead({
      title: "Teams",
      description: SITE_DESCRIPTION,
      pathname: "/teams",
    });

    const titleMetas = head.meta.filter((entry) => "title" in entry);
    expect(titleMetas).toHaveLength(1);
    expect(titleMetas[0]).toEqual({ title: `Teams | ${Club.name}` });

    const descriptions = head.meta.filter(
      (entry) => "name" in entry && entry.name === "description",
    );
    expect(descriptions).toHaveLength(1);

    expect(head.links).toEqual([{ rel: "canonical", href: `${Club.url}/teams` }]);
  });
});

describe("buildSitemapXml", () => {
  it("escapes special characters in loc values", () => {
    const xml = buildSitemapXml([`${Club.url}/teams?x=1&y=2`]);
    expect(xml).toContain("&amp;");
    expect(xml).toContain("<loc>");
  });
});

describe("ROBOTS_TXT", () => {
  it("allows crawlers and references the sitemap", () => {
    expect(ROBOTS_TXT).toContain("Allow: /");
    expect(ROBOTS_TXT).toContain(`${Club.url}/sitemap.xml`);
  });
});

describe("buildLlmsTxt", () => {
  it("lists generic team names and the public club contact address", () => {
    const text = buildLlmsTxt(["Team A", "Team B"]);
    expect(text).toContain("Team A");
    expect(text).toContain("Team B");
    expect(text).toContain(Club.email);
  });
});

describe("buildPublicSitemapUrls", () => {
  it("includes static paths and team detail pages", () => {
    const urls = buildPublicSitemapUrls(["herren1"]);
    expect(urls).toContain(Club.url);
    expect(urls).toContain(`${Club.url}/teams/herren1`);
  });
});

describe("buildHomeSportsEventScripts", () => {
  it("skips finished matches and non-home games", () => {
    const scripts = buildHomeSportsEventScripts(
      [
        {
          uuid: "m1",
          date: "2099-12-01",
          time: "20:00",
          host: "guest-uuid",
          results: null,
          _embedded: {
            team1: { uuid: "guest-uuid", name: "Team A", sportsclubUuid: "c1" },
            team2: { uuid: "other", name: "Team B", sportsclubUuid: "c2" },
          },
        },
      ],
      [{ uuid: "home-uuid" }],
    );
    expect(scripts).toHaveLength(0);
  });

  it("builds SportsEvent JSON-LD for upcoming home matches", () => {
    const scripts = buildHomeSportsEventScripts(
      [
        {
          uuid: "m2",
          date: "2099-12-01",
          time: "20:00",
          host: "home-uuid",
          results: null,
          location: { uuid: "loc", name: "Halle" },
          _embedded: {
            team1: { uuid: "home-uuid", name: "Team A", sportsclubUuid: "c1" },
            team2: { uuid: "away", name: "Team B", sportsclubUuid: "c2" },
          },
        },
      ],
      [{ uuid: "home-uuid" }],
    );
    expect(scripts).toHaveLength(1);
    const payload = JSON.parse(scripts[0].children);
    expect(payload["@type"]).toBe("SportsEvent");
    expect(payload.name).toContain("Team A");
  });
});

describe("buildSportsOrganizationJsonLd", () => {
  it("uses the public logo asset path", () => {
    expect(buildSportsOrganizationJsonLd().logo).toBe(`${Club.url}/assets/logos/logo.png`);
  });
});
