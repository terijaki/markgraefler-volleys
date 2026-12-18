import { createFileRoute } from "@tanstack/react-router";
import { buildLlmsTxt } from "@webapp/lib/seo";
import { listTeamsFn } from "@webapp/server/functions/teams";

const CACHE_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "public, max-age=3600, s-maxage=86400",
};

export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: async () => {
        const { items: teams } = await listTeamsFn();
        const body = buildLlmsTxt(teams.map((team) => team.name));
        return new Response(body, { status: 200, headers: CACHE_HEADERS });
      },
    },
  },
});
