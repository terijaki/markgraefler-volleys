/**
 * Derive a member's public proxy email from their slug using the environment's
 * recipient domain and optional branch plus-address suffix.
 */

import { Mail } from "@/project.config";
import { sanitizeBranchName } from "@utils/branch";

export function getContentProxyAliasDomain(cdkEnvironment = process.env.CDK_ENVIRONMENT): string {
  if (cdkEnvironment === "prod") {
    return Mail.prod.recipientDomain;
  }
  return Mail.dev.recipientDomain;
}

export function getContentProxyAliasBranchName(
  cdkEnvironment = process.env.CDK_ENVIRONMENT,
  branchName = process.env.BRANCH_NAME,
): string | undefined {
  if (cdkEnvironment === "prod") {
    return undefined;
  }
  if (!branchName || branchName === "main") {
    return undefined;
  }
  const sanitized = sanitizeBranchName(branchName);
  if (!sanitized || sanitized === "main") {
    return undefined;
  }
  return sanitized;
}

export function memberProxyEmail(
  slug: string,
  cdkEnvironment = process.env.CDK_ENVIRONMENT,
  branchName = process.env.BRANCH_NAME,
): string {
  const domain = getContentProxyAliasDomain(cdkEnvironment);
  const branch = getContentProxyAliasBranchName(cdkEnvironment, branchName);
  const suffix = branch ? `+${branch}` : "";
  return `${slug}${suffix}@${domain}`;
}
