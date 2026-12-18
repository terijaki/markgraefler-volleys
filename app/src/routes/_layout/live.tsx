import { createFileRoute } from "@tanstack/react-router";
import { Radio } from "lucide-react";
import HomeLiveTicker from "@webapp/components/homepage/HomeLiveTicker";
import PageWithHeading from "@webapp/components/layout/PageWithHeading";
import { buildHomeLiveTickerMatches } from "@webapp/lib/live-ticker-data";
import { buildPageHead } from "@webapp/lib/seo";
import { getSamsTickerFn, listSamsTeamsFn } from "@webapp/server/functions/sams";

export const Route = createFileRoute("/_layout/live")({
  loader: async () => {
    const [ticker, samsTeamsResult] = await Promise.all([getSamsTickerFn(), listSamsTeamsFn()]);
    return {
      ticker,
      teams: samsTeamsResult.teams,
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
  const { ticker, teams } = Route.useLoaderData();
  const { ourMatches, hasOpenMatches } = buildHomeLiveTickerMatches(
    ticker?.liveMatches ?? [],
    teams,
  );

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
