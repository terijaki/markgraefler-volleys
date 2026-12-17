import type { PluginOption } from "vite-plus";
import {
  SOCIAL_TABLE_ENV_VAR,
  computeSocialTableName,
  computeSamsDataTableName,
} from "../../lib/db/env.ts";
import { getSanitizedBranch } from "../../utils/deploy-branch.ts";

function setDefaultEnv(name: string, value: string) {
  if (!process.env[name]) {
    process.env[name] = value;
  }
}

/**
 * Computes AWS resource names using the sanitized branch suffix.
 * Varlock runs before this plugin (see vite.config.ts) and sets BRANCH_NAME from $VARLOCK_BRANCH.
 */
export function localAwsResourceEnvPlugin(): PluginOption {
  return {
    name: "local-aws-resource-env",
    apply: "serve",
    config() {
      const environment = process.env.CDK_ENVIRONMENT || "dev";

      // Skip resource name computation in production
      if (environment === "prod") return;

      // Compute sanitized branch for resource names (e.g., DynamoDB tables, S3 buckets)
      const sanitizedBranch = getSanitizedBranch();
      const branchSuffix = sanitizedBranch ? `-${sanitizedBranch}` : "";

      setDefaultEnv(SOCIAL_TABLE_ENV_VAR, computeSocialTableName(environment, sanitizedBranch));
      setDefaultEnv("SAMS_TABLE_NAME", computeSamsDataTableName(environment, sanitizedBranch));
      setDefaultEnv(
        "MEDIA_BUCKET_NAME",
        `markgraefler-volleys-media-${environment}${branchSuffix}`,
      );

      const envPrefix = `${environment}${branchSuffix}-`;
      setDefaultEnv(
        "MEDIA_CLOUDFRONT_URL",
        `https://${envPrefix}media.new.markgraefler-volleys.de`,
      );
    },
  };
}
