import { createFileRoute } from "@tanstack/react-router";
import { Radio } from "lucide-react";
import HomeLiveTicker from "@webapp/components/homepage/HomeLiveTicker";
import PageWithHeading from "@webapp/components/layout/PageWithHeading";
import { seedLiveTickerQueries } from "@webapp/lib/live-ticker-query-seed";
import { tryListSamsTeamsForRoute } from "@webapp/lib/sams-loader-fallback";
import { buildPageHead } from "@webapp/lib/seo";
import { getSamsTickerFn } from "@webapp/server/functions/sams";
import { useHomeLiveTickerData } from "@webapp/hooks/useHomeLiveTicker";

export const Route = createFileRoute("/_layout/live")({
  loader: async ({ context }) => {
    const [ticker, samsTeamsResult] = await Promise.all([
      getSamsTickerFn().catch((error) => {
        console.warn("SAMS live ticker unavailable for route loader", {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }),
      tryListSamsTeamsForRoute(),
    ]);
    const updatedAt = Date.now();
    seedLiveTickerQueries(context.queryClient, {
      ticker,
      samsTeams: samsTeamsResult,
      updatedAt,
    });
    return {};
  },
  head: () =>
    buildPageHead({
      title: "Live",
      description: "Live-Ergebnisse und aktuelle Spielstände der Markgräfler Volleys Mannschaften.",
      pathname: "/live",
    }),
  component: RouteComponent,
});

function RouteComponent() {
  const { ourMatches, hasOpenMatches } = useHomeLiveTickerData();

  return (
    <PageWithHeading
      title="Live"
      subtitle={hasOpenMatches ? "Aktuelle Ergebnisse unserer Teams" : "Ergebnisse unserer Teams"}
      icon={Radio}
    >
      <HomeLiveTicker matches={ourMatches} />
    </PageWithHeading>
  );
}
