/**
 * Teams server functions — git-managed content (no CMS writes).
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getPublicTeamBySlug, getPublicTeams, type PublicTeam } from "@webapp/content";

export type { PublicTeam };

export const listTeamsFn = createServerFn().handler(async () => getPublicTeams());

export const getTeamBySlugFn = createServerFn()
  .validator(z.object({ slug: z.string() }))
  .handler(async ({ data }) => getPublicTeamBySlug(data.slug));
