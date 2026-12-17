/**
 * Members server functions — git-managed content (no CMS writes).
 */

import { createServerFn } from "@tanstack/react-start";
import { getPublicMembers, getPublicTrainers, type PublicMember } from "@webapp/content";

export type { PublicMember };

export const listMembersFn = createServerFn().handler(async () => getPublicMembers());

export const getTrainersFn = createServerFn().handler(async () => getPublicTrainers());
