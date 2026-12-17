/**
 * Sponsors server functions — git-managed content (no CMS writes).
 * Expired sponsors are filtered at request time via `expiresAt`.
 */

import { createServerFn } from "@tanstack/react-start";
import { getPublicSponsors, type PublicSponsor } from "@webapp/content";

export type { PublicSponsor };

export const listSponsorsFn = createServerFn().handler(async () => getPublicSponsors());
