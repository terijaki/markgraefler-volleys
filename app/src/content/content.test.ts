import { describe, expect, it } from "vite-plus/test";
import {
  getPublicMember,
  getPublicSponsors,
  getPublicTeamBySlug,
  getPublicTeams,
  listTrainerSlugs,
  memberProxyEmail,
} from "./index";
import { locations } from "./locations";
import { members } from "./members";
import { selectActiveSponsors } from "./sponsors";
import { teams } from "./teams";

describe("git-managed content", () => {
  it("exposes stable team slugs for public routes and ICS", () => {
    expect(Object.keys(teams).sort()).toEqual(["herren1", "herren2", "herren3"]);
    expect(getPublicTeamBySlug("herren1")?.sbvvTeamId).toBe("b8c88818-7e84-4485-9cb8-55f873ccc5c5");
  });

  it("type-checks trainer and location cross-references at runtime", () => {
    for (const team of getPublicTeams().items) {
      for (const slug of team.trainerIds) {
        expect(Object.hasOwn(members, slug)).toBe(true);
      }
      for (const schedule of team.trainingSchedules) {
        expect(Object.hasOwn(locations, schedule.locationId)).toBe(true);
      }
    }
  });

  it("derives proxy emails from slug with prod/dev branch conventions", () => {
    expect(memberProxyEmail("bjoern.kohnen", "prod", "main")).toBe(
      "bjoern.kohnen@markgraefler-volleys.de",
    );
    expect(memberProxyEmail("bjoern.kohnen", "dev", "feat-x")).toBe(
      "bjoern.kohnen+feat-x@new.markgraefler-volleys.de",
    );
    expect(memberProxyEmail("bjoern.kohnen", "dev", "main")).toBe(
      "bjoern.kohnen@new.markgraefler-volleys.de",
    );
  });

  it("builds public member avatar paths from content assets", () => {
    const member = getPublicMember("marko.bogicevic");
    expect(member?.avatarSrc).toBe("/content-images/members/marko.bogicevic-800w.webp");
    expect(getPublicMember("sophia.erschig")?.avatarSrc).toBeUndefined();
  });

  it("builds public sponsor logo paths as WebP variants", () => {
    const active = getPublicSponsors(new Date("2099-01-01T00:00:00.000Z"));
    const sponsor = active.items.find((s) => s.slug === "spielzeit-ninja");
    expect(sponsor?.logoSrc).toBe("/content-images/sponsors/spielzeit-ninja-800w.webp");
  });

  it("lists trainer slugs for mail group aliases", () => {
    expect(listTrainerSlugs().sort()).toEqual([
      "marko.bogicevic",
      "milos.medic",
      "sophia.erschig",
      "thomas.seywald",
    ]);
  });

  it("filters expired sponsors at request time", () => {
    const active = getPublicSponsors(new Date("2099-01-01T00:00:00.000Z"));
    expect(active.items.map((s) => s.slug)).toContain("spielzeit-ninja");
  });

  it("excludes sponsors with past expiresAt while keeping future and unset", () => {
    const now = new Date("2024-06-15T12:00:00.000Z");
    const active = selectActiveSponsors(
      [
        { slug: "sponsor-unset", name: "Unset Expiry" },
        { slug: "sponsor-future", name: "Future Expiry", expiresAt: "2099-12-31T00:00:00.000Z" },
        { slug: "sponsor-past", name: "Past Expiry", expiresAt: "2020-01-01T00:00:00.000Z" },
      ],
      now,
    );
    expect(active.map((s) => s.slug).sort()).toEqual(["sponsor-future", "sponsor-unset"]);
  });
});
