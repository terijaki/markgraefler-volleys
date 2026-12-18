import { createFileRoute } from "@tanstack/react-router";
import { Radio } from "lucide-react";
import HomeLiveTicker from "@webapp/components/homepage/HomeLiveTicker";
import PageWithHeading from "@webapp/components/layout/PageWithHeading";
import { tryListSamsTeamsForRoute } from "@webapp/lib/sams-loader-fallback";
import { buildPageHead } from "@webapp/lib/seo";
import { getSamsTickerFn } from "@webapp/server/functions/sams";
import { useHomeLiveTickerData } from "@webapp/hooks/useHomeLiveTicker";

export const Route = createFileRoute("/_layout/live")({
  loader: async () => {
    const [ticker, samsTeamsResult] = await Promise.all([
      getSamsTickerFn().catch((error) => {
        console.warn("SAMS live ticker unavailable for route loader", {
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }),
      tryListSamsTeamsForRoute(),
    ]);
    return {
      ticker,
      samsTeams: samsTeamsResult,
      seededAt: Date.now(),
    };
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
  const { ticker, samsTeams, seededAt } = Route.useLoaderData();
  const { ourMatches, hasOpenMatches } = useHomeLiveTickerData({
    initialTicker: ticker,
    initialSamsTeams: samsTeams,
    initialDataUpdatedAt: seededAt,
  });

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
