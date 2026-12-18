import {
  Anchor,
  Avatar,
  Box,
  Button,
  Card,
  CardSection,
  Center,
  Flex,
  Group,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import CardTitle from "@webapp/components/CardTitle";
import CenteredLoader from "@webapp/components/CenteredLoader";
import ImageGallery from "@webapp/components/ImageGallery";
import PageWithHeading from "@webapp/components/layout/PageWithHeading";
import MapsLink from "@webapp/components/MapsLink";
import Matches from "@webapp/components/Matches";
import RankingTable from "@webapp/components/RankingTable";
import dayjs from "dayjs";
import de from "dayjs/locale/de";
import weekday from "dayjs/plugin/weekday";
import { Megaphone as IconSubscribe, Users } from "lucide-react";
import { Suspense, useMemo } from "react";
import type { PublicLocation } from "@webapp/content";
import type { PublicMember } from "@webapp/server/functions/members";
import type { PublicTeam } from "@webapp/server/functions/teams";
import { tryListSamsTeamsForRoute } from "@webapp/lib/sams-loader-fallback";
import { buildHomeSportsEventScripts, buildPageHead } from "@webapp/lib/seo";
import {
  getSamsRosterByTeamUuidFn,
  loadSamsMatchesProjectionFn,
  loadSamsRankingsProjectionFn,
} from "@/app/src/server/functions/sams";
import { listLocationsFn } from "@/app/src/server/functions/locations";
import { listMembersFn } from "@/app/src/server/functions/members";
import { getTeamBySlugFn } from "@/app/src/server/functions/teams";
import { getWebcalLinkFn } from "@/app/src/server/functions/webcal";
import type { LeagueMatchesResponse, RosterResponse } from "@/lambda/sams/types";
import {
  dedupeSamsRosterOfficials,
  rosterOfficialDisplayName,
  rosterOfficialSortGivenName,
} from "@utils/sams-roster-officials";

dayjs.locale(de);
dayjs.extend(weekday);

export const Route = createFileRoute("/_layout/teams/$slug")({
  loader: async ({ params }) => {
    const { slug } = params;
    const team = await getTeamBySlugFn({ data: { slug } });
    if (!team) {
      throw notFound();
    }

    const [samsTeamsResult, webcalLink, membersResult, locationsResult] = await Promise.all([
      tryListSamsTeamsForRoute(),
      getWebcalLinkFn({ data: { path: `/ics/${slug}.ics` } }).catch(() => ""),
      listMembersFn(),
      listLocationsFn(),
    ]);

    const samsTeam = samsTeamsResult.teams.find((t) => t.uuid === team.sbvvTeamId);

    if (!samsTeam) {
      return {
        team,
        samsTeam: undefined,
        rankings: undefined,
        rankingsLoadFailed: false,
        matches: undefined,
        matchesLoadFailed: false,
        webcalLink,
        members: membersResult.items,
        locations: locationsResult.items,
        roster: undefined,
        rosterLoadFailed: false,
      };
    }

    let rankings: Awaited<ReturnType<typeof loadSamsRankingsProjectionFn>> | undefined;
    let rankingsLoadFailed = false;
    let matches: LeagueMatchesResponse | undefined;
    let matchesLoadFailed = false;
    let roster: RosterResponse | undefined;
    let rosterLoadFailed = false;

    if (samsTeam.leagueUuid) {
      try {
        rankings = await loadSamsRankingsProjectionFn({
          data: { leagueUuids: [samsTeam.leagueUuid] },
        });
      } catch (error) {
        console.warn("SAMS rankings unavailable for team page", {
          slug,
          error: error instanceof Error ? error.message : String(error),
        });
        rankingsLoadFailed = true;
      }
    }

    try {
      const loaded = await loadSamsMatchesProjectionFn({
        data: { team: samsTeam.uuid, season: samsTeam.seasonUuid },
      });
      matches = loaded ?? undefined;
    } catch (error) {
      console.warn("SAMS matches unavailable for team page", {
        slug,
        error: error instanceof Error ? error.message : String(error),
      });
      matchesLoadFailed = true;
    }

    try {
      roster = (await getSamsRosterByTeamUuidFn({ data: samsTeam.uuid })) ?? undefined;
    } catch (error) {
      console.warn("SAMS roster unavailable for team page", {
        slug,
        error: error instanceof Error ? error.message : String(error),
      });
      rosterLoadFailed = true;
    }

    return {
      team,
      samsTeam,
      rankings,
      rankingsLoadFailed,
      matches,
      matchesLoadFailed,
      webcalLink,
      members: membersResult.items,
      locations: locationsResult.items,
      roster,
      rosterLoadFailed,
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {};
    }
    const { team, matches, samsTeam } = loaderData;
    const leaguePart = team.league ? ` (${team.league})` : "";
    const eventScripts = buildHomeSportsEventScripts(
      matches?.matches,
      samsTeam ? [samsTeam] : undefined,
    );
    return buildPageHead({
      title: team.name,
      description: `Mannschaft ${team.name}${leaguePart} der Markgräfler Volleys — Spielplan, Tabelle, Trainingszeiten und Ansprechpartner.`,
      pathname: `/teams/${team.slug}`,
      scripts: eventScripts.length > 0 ? eventScripts : undefined,
    });
  },
  component: RouteComponent,
});

function TeamSamsSectionUnavailable({ title }: { title: string }) {
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      <Text c="dimmed">Diese Angaben konnten derzeit nicht geladen werden.</Text>
    </Card>
  );
}

function RouteComponent() {
  const loaderData = Route.useLoaderData();
  const { team, members, locations, roster, rosterLoadFailed } = loaderData;

  return (
    <PageWithHeading title={team.name} subtitle={team.league || undefined} icon={Users}>
      <Stack>
        <TeamSchedule team={team} locations={locations} />
        <TeamTrainers team={team} members={members} />
        <TeamRoster
          roster={roster ?? undefined}
          rosterLoadFailed={rosterLoadFailed}
          team={team}
          members={members}
        />
        <Suspense fallback={<CenteredLoader text="Lade Fotos..." />}>
          <TeamPictures team={team} />
        </Suspense>
        <Suspense fallback={<CenteredLoader text="Lade Tabelle..." />}>
          {loaderData.samsTeam?.leagueUuid &&
            (loaderData.rankingsLoadFailed ? (
              <TeamSamsSectionUnavailable title="Tabelle" />
            ) : (
              <RankingTable
                leagueUuid={loaderData.samsTeam.leagueUuid}
                initialData={loaderData.rankings?.[0]}
                currentTeamId={loaderData.samsTeam.uuid}
                loaderOnly
              />
            ))}
        </Suspense>
        <Suspense fallback={<CenteredLoader text="Lade Spielplan..." />}>
          <TeamCalendar loaderSamsTeam={loaderData.samsTeam} webcalLink={loaderData.webcalLink} />
        </Suspense>
        <Suspense fallback={<CenteredLoader text="Lade Spielplan..." />}>
          <TeamMatches
            loaderSamsTeam={loaderData.samsTeam}
            loaderMatches={loaderData.matches}
            matchesLoadFailed={loaderData.matchesLoadFailed}
          />
        </Suspense>
        <Center>
          <Button component={Link} to="/#mannschaften">
            zu den anderen Mannschaften
          </Button>
        </Center>
      </Stack>
    </PageWithHeading>
  );
}

function TeamCalendar({
  loaderSamsTeam,
  webcalLink,
}: {
  loaderSamsTeam: ReturnType<typeof Route.useLoaderData>["samsTeam"];
  webcalLink: string;
}) {
  if (!loaderSamsTeam) return null;

  return (
    <Card>
      <CardTitle>Mannschaftskalender</CardTitle>
      <Text>
        <Anchor
          href={webcalLink}
          style={{ display: "inline-flex", gap: 4, alignItems: "baseline" }}
        >
          <IconSubscribe /> Abboniere unseren Kalender
        </Anchor>
        , um neue Termine saisonübergreifend automatisch in deiner Kalender-App zu empfangen.
      </Text>
    </Card>
  );
}

function TeamMatches({
  loaderSamsTeam,
  loaderMatches,
  matchesLoadFailed,
}: {
  loaderSamsTeam: ReturnType<typeof Route.useLoaderData>["samsTeam"];
  loaderMatches?: LeagueMatchesResponse;
  matchesLoadFailed?: boolean;
}) {
  const matches = loaderMatches;
  const currentMonth = dayjs().month() + 1;
  const isOffSeason = currentMonth >= 5 && currentMonth <= 9;

  if (matchesLoadFailed) {
    return <TeamSamsSectionUnavailable title="Spielplan" />;
  }

  if (!loaderSamsTeam || !matches) {
    return (
      <Card>
        <CardTitle>Keine Spieltermine gefunden</CardTitle>
        {isOffSeason && (
          <Text>
            Die Saison im Hallenvolleyball findet in der Regel in den Monaten von September bis
            April statt.
          </Text>
        )}
      </Card>
    );
  }

  const futureMatches = matches?.matches.filter((m) => !m.results?.winner);
  const pastMatches = matches?.matches.filter((m) => !!m.results?.winner);

  futureMatches?.sort((a, b) => dayjs(a.date).diff(dayjs(b.date)));
  pastMatches?.sort((a, b) => dayjs(b.date).diff(dayjs(a.date)));

  return (
    <>
      {pastMatches && pastMatches.length > 0 && (
        <Card>
          <CardTitle>Ergebnisse</CardTitle>
          <CardSection p={{ base: undefined, sm: "sm" }}>
            <Matches
              type="past"
              matches={pastMatches}
              timestamp={matches?.timestamp ? new Date(matches.timestamp) : undefined}
              highlightTeamUuid={loaderSamsTeam?.uuid}
              uniqueLeague
            />
          </CardSection>
        </Card>
      )}
      {futureMatches && futureMatches.length > 0 ? (
        <Card>
          <CardTitle>Spielplan</CardTitle>
          <CardSection p={{ base: undefined, sm: "sm" }}>
            <Matches
              type="future"
              matches={futureMatches}
              timestamp={matches?.timestamp ? new Date(matches.timestamp) : undefined}
              highlightTeamUuid={loaderSamsTeam?.uuid}
            />
          </CardSection>
        </Card>
      ) : (
        <Card>
          <CardTitle>Spielplan</CardTitle>
          <Text>Aktuell stehen keine weiteren Spieltermine für diese Saison an.</Text>
          {isOffSeason && (
            <Text>
              Die Saison im Hallenvolleyball findet in der Regel in den Monaten von September bis
              April statt.
            </Text>
          )}
        </Card>
      )}
    </>
  );
}

function TeamSchedule({ team, locations }: { team: PublicTeam; locations: PublicLocation[] }) {
  if (!team.trainingSchedules || team.trainingSchedules.length === 0) return null;

  return (
    <Card>
      <Stack>
        <CardTitle>Trainingszeiten</CardTitle>
        <Flex columnGap="xl" rowGap="md" wrap="wrap">
          {team.trainingSchedules.map((schedule) => {
            const location = locations.find((loc) => loc.id === schedule.locationId);
            const dayNames = schedule.days.map((d) => `${dayjs().weekday(d).format("dddd")}s`);
            const separator = dayNames.length > 2 ? ", " : " & ";
            const scheduleKey = `${schedule.days.join("-")}-${schedule.startTime}-${schedule.endTime}`;

            return (
              <Stack key={scheduleKey} gap={0}>
                <Text>
                  {dayNames.join(separator)} {schedule.startTime} - {schedule.endTime} Uhr
                </Text>
                {location && (
                  <MapsLink
                    name={location.name}
                    street={location.street}
                    postal={location.postal}
                    city={location.city}
                  />
                )}
              </Stack>
            );
          })}
        </Flex>
      </Stack>
    </Card>
  );
}

function TeamMemberRow({ member, avatarUrl }: { member: PublicMember; avatarUrl?: string }) {
  const content = (
    <Group align="center">
      <Avatar src={avatarUrl} name={member.name} />
      <Stack gap={0}>
        <Text fw="bold" c="mvGreen">
          {member.name}
        </Text>
        {member.proxyEmail && (
          <Text c="dimmed" size="xs">
            {member.proxyEmail}
          </Text>
        )}
      </Stack>
    </Group>
  );

  if (member.proxyEmail) {
    return (
      <Anchor href={`mailto:${member.proxyEmail}`} underline="never">
        {content}
      </Anchor>
    );
  }

  return content;
}

function TeamMemberList({ title, memberList }: { title: string; memberList?: PublicMember[] }) {
  if (!memberList || memberList.length === 0) return null;

  return (
    <Stack>
      <CardTitle>{title}</CardTitle>
      <Flex wrap="wrap" gap="xl">
        {memberList.map((member) => (
          <TeamMemberRow key={member.id} member={member} avatarUrl={member.avatarSrc} />
        ))}
      </Flex>
    </Stack>
  );
}

function TeamTrainers({ team, members }: { team: PublicTeam; members: PublicMember[] }) {
  const trainers = team.trainerIds
    ?.map((id) => members.find((m) => m.id === id))
    .filter((x): x is NonNullable<typeof x> => x != null);
  const contacts = team.pointOfContactIds
    ?.map((id) => members.find((m) => m.id === id))
    .filter((x): x is NonNullable<typeof x> => x != null);

  if (!trainers?.length && !contacts?.length) {
    return (
      <Card>
        <Text>
          Bei Fragen und Interesse zu dieser Mannschaft, wende dich bitte an{" "}
          <Anchor href="mailto:info@markgraefler-volleys.de">info@markgraefler-volleys.de</Anchor>
        </Text>
      </Card>
    );
  }

  return (
    <Card>
      <Flex wrap="wrap" columnGap="xl" rowGap="md">
        <TeamMemberList title="Trainer" memberList={trainers} />
        <TeamMemberList
          title={contacts && contacts.length > 1 ? "Ansprechpersonen" : "Ansprechperson"}
          memberList={contacts}
        />
      </Flex>
    </Card>
  );
}

function compareRosterPlayers(
  a: { jerseyNumber?: number; name: string },
  b: { jerseyNumber?: number; name: string },
): number {
  if (a.jerseyNumber != null && b.jerseyNumber != null && a.jerseyNumber !== b.jerseyNumber) {
    return a.jerseyNumber - b.jerseyNumber;
  }
  if ((a.jerseyNumber != null) !== (b.jerseyNumber != null)) {
    return a.jerseyNumber != null ? -1 : 1;
  }
  return rosterOfficialSortGivenName(a.name).localeCompare(
    rosterOfficialSortGivenName(b.name),
    "de",
  );
}

function JerseyNumber({ number }: { number?: number }) {
  const hasNumber = number != null;
  return (
    <Box
      w={48}
      h={48}
      style={{
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: "50%",
        background: hasNumber ? "var(--mantine-color-mvGreen-6)" : "var(--mantine-color-mvSand-2)",
        color: hasNumber ? "white" : "var(--mantine-color-dimmed)",
        fontWeight: 800,
        fontSize: hasNumber ? (number >= 10 ? "1.1rem" : "1.35rem") : "1rem",
        letterSpacing: hasNumber ? "-0.02em" : undefined,
        fontVariantNumeric: "tabular-nums",
        lineHeight: 1,
      }}
      aria-label={hasNumber ? `Trikotnummer ${number}` : "Keine Trikotnummer"}
    >
      {hasNumber ? number : "–"}
    </Box>
  );
}

function TeamRoster({
  roster,
  rosterLoadFailed,
  team,
  members,
}: {
  roster?: RosterResponse;
  rosterLoadFailed?: boolean;
  team: PublicTeam;
  members: PublicMember[];
}) {
  const cmsTrainerNames = useMemo(
    () =>
      team.trainerIds
        ?.map((id) => members.find((m) => m.id === id)?.name)
        .filter((name): name is string => Boolean(name)) ?? [],
    [members, team.trainerIds],
  );

  const officialsWithRole = useMemo(
    () => (roster ? dedupeSamsRosterOfficials(roster.officials, { cmsTrainerNames }) : []),
    [cmsTrainerNames, roster],
  );

  if (rosterLoadFailed) {
    return <TeamSamsSectionUnavailable title="Kader" />;
  }

  if (!roster) return null;

  const sortedPlayers = [...roster.players].sort(compareRosterPlayers);

  if (!sortedPlayers.length && !officialsWithRole.length) return null;
  return (
    <Card>
      <Stack gap="lg">
        <CardTitle>Kader</CardTitle>
        {sortedPlayers.length > 0 && (
          <SimpleGrid cols={{ base: 1, xs: 2, sm: 3, md: 4 }} spacing="md">
            {sortedPlayers.map((player) => (
              <Group key={player.uuid} gap="sm" wrap="nowrap" align="center">
                {player.portraitImageLink ? (
                  <Avatar src={player.portraitImageLink} name={player.name} size={48} radius="xl" />
                ) : (
                  <JerseyNumber number={player.jerseyNumber} />
                )}
                <Stack gap={2} style={{ minWidth: 0 }}>
                  {player.portraitImageLink && player.jerseyNumber != null && (
                    <Text
                      size="xs"
                      fw={700}
                      c="mvGreen"
                      tt="uppercase"
                      style={{ letterSpacing: "0.04em" }}
                    >
                      Nr. {player.jerseyNumber}
                    </Text>
                  )}
                  <Text fw={700} c="mvGreen" truncate>
                    {rosterOfficialDisplayName(player.name)}
                  </Text>
                  {player.position && (
                    <Text c="dimmed" size="xs" truncate>
                      {player.position}
                    </Text>
                  )}
                </Stack>
              </Group>
            ))}
          </SimpleGrid>
        )}
        {officialsWithRole.length > 0 && (
          <Stack gap="sm">
            <Text fw={700} size="sm" c="dimmed" tt="uppercase" style={{ letterSpacing: "0.06em" }}>
              Offizielle
            </Text>
            <SimpleGrid cols={{ base: 1, xs: 2, sm: 3 }} spacing="md">
              {officialsWithRole.map((official) => (
                <Group key={official.uuid} gap="sm" wrap="nowrap" align="center">
                  <Avatar
                    name={rosterOfficialDisplayName(official.name)}
                    size={40}
                    radius="xl"
                    color="mvGreen"
                  />
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text fw={700} c="mvGreen" truncate>
                      {rosterOfficialDisplayName(official.name)}
                    </Text>
                    <Text c="dimmed" size="xs" truncate>
                      {official.role}
                    </Text>
                  </Stack>
                </Group>
              ))}
            </SimpleGrid>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

function TeamPictures({ team }: { team: PublicTeam }) {
  if (!team.pictureSrcs || team.pictureSrcs.length === 0) return null;

  return (
    <Card>
      <CardTitle>Team Fotos</CardTitle>
      <ImageGallery images={team.pictureSrcs} />
    </Card>
  );
}
