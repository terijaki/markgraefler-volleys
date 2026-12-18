import { createFileRoute } from "@tanstack/react-router";
import { buildPublicSitemapUrls } from "@webapp/lib/public-sitemap";
import { buildSitemapXml } from "@webapp/lib/seo";
import { listTeamsFn } from "@webapp/server/functions/teams";

const CACHE_HEADERS = {
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": "public, max-age=3600, s-maxage=86400",
};

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const { items: teams } = await listTeamsFn();
        const urls = buildPublicSitemapUrls(teams.map((team) => team.slug));
        const body = buildSitemapXml(urls);
        return new Response(body, { status: 200, headers: CACHE_HEADERS });
      },
    },
  },
});
