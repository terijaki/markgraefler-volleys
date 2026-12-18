import { createFileRoute } from "@tanstack/react-router";
import { ROBOTS_TXT } from "@webapp/lib/seo";

const CACHE_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "public, max-age=3600, s-maxage=86400",
};

export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: async () => new Response(ROBOTS_TXT, { status: 200, headers: CACHE_HEADERS }),
    },
  },
});
