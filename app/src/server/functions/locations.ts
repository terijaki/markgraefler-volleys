/**
 * Locations server functions — git-managed content (no CMS writes).
 */

import { createServerFn } from "@tanstack/react-start";
import { getPublicLocations, type PublicLocation } from "@webapp/content";

export type { PublicLocation };

export const listLocationsFn = createServerFn().handler(async () => getPublicLocations());
