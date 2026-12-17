/**
 * Load private member emails from SSM Parameter Store under MEMBER_EMAILS_SSM_PREFIX.
 * Cached in Lambda memory with a short TTL to keep GetParametersByPath off the hot path.
 */

import {
  GetParametersByPathCommand,
  type GetParametersByPathCommandOutput,
  SSMClient,
} from "@aws-sdk/client-ssm";

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

export type MemberEmailCache = {
  emailsBySlug: Map<string, string>;
  fetchedAtMs: number;
};

let cached: MemberEmailCache | null = null;

export function resetMemberEmailCache(): void {
  cached = null;
}

function parameterNameToSlug(parameterName: string, prefix: string): string | null {
  const normalizedPrefix = prefix.endsWith("/") ? prefix : `${prefix}/`;
  if (!parameterName.startsWith(normalizedPrefix)) return null;
  const slug = parameterName.slice(normalizedPrefix.length);
  return slug.length > 0 ? slug : null;
}

function normalizeSsmPath(prefix: string): string {
  const stripped = prefix.replace(/\/+$/, "");
  return stripped.length > 0 ? stripped : prefix;
}

export async function fetchMemberEmailsBySlug(
  ssm: SSMClient,
  prefix: string,
): Promise<Map<string, string>> {
  const emailsBySlug = new Map<string, string>();
  let nextToken: string | undefined;
  const path = normalizeSsmPath(prefix);

  do {
    const response: GetParametersByPathCommandOutput = await ssm.send(
      new GetParametersByPathCommand({
        Path: path,
        Recursive: false,
        WithDecryption: true,
        NextToken: nextToken,
      }),
    );

    for (const parameter of response.Parameters ?? []) {
      if (!parameter.Name || !parameter.Value) continue;
      const slug = parameterNameToSlug(parameter.Name, prefix);
      if (!slug) continue;
      emailsBySlug.set(slug, parameter.Value);
    }

    nextToken = response.NextToken;
  } while (nextToken);

  return emailsBySlug;
}

export async function getCachedMemberEmailsBySlug(options: {
  ssm: SSMClient;
  prefix: string;
  nowMs?: number;
  ttlMs?: number;
}): Promise<Map<string, string>> {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;

  if (cached && nowMs - cached.fetchedAtMs < ttlMs) {
    return cached.emailsBySlug;
  }

  const emailsBySlug = await fetchMemberEmailsBySlug(options.ssm, options.prefix);
  cached = { emailsBySlug, fetchedAtMs: nowMs };
  return emailsBySlug;
}
