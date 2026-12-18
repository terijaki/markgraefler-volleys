import { createFileRoute } from "@tanstack/react-router";
import { Users } from "lucide-react";
import PageWithHeading from "@webapp/components/layout/PageWithHeading";
import MembersDirectory from "@webapp/components/members/MembersDirectory";
import { buildPageHead } from "@webapp/lib/seo";
import { listMembersFn } from "@webapp/server/functions/members";

export const Route = createFileRoute("/_layout/member")({
  loader: async () => {
    const data = await listMembersFn();
    return { members: data.items };
  },
  head: () =>
    buildPageHead({
      title: "Funktionäre",
      description:
        "Ansprechpartner:innen und Funktionäre der Markgräfler Volleys Spielgemeinschaft von TV Staufen und VC Müllheim.",
      pathname: "/member",
    }),
  component: RouteComponent,
});

function RouteComponent() {
  const { members } = Route.useLoaderData();

  return (
    <PageWithHeading
      title="Funktionäre der Spielgemeinschaft"
      subtitle="Ansprechpartner:innen des TV Staufen und VC Müllheim"
      icon={Users}
    >
      <MembersDirectory members={members} />
    </PageWithHeading>
  );
}
