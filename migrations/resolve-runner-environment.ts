import { getSanitizedBranch } from "@/utils/deploy-branch";
import {
  computeMigrationsTableName,
  computeSamsDataTableName,
  computeSocialTableName,
} from "@/lib/db/env";
import type { MigrationTableNames } from "./define-migration";

export type RunnerStageInput = "dev" | "prod";

export type RunnerEnvironment = {
  environment: "prod" | "dev";
  branch: string;
  slug: string;
  tableNames: MigrationTableNames;
};

export function applyRunnerStageToProcessEnv(stage: RunnerStageInput): void {
  if (stage === "prod") {
    process.env.CDK_ENVIRONMENT = "prod";
    process.env.CDK_BRANCH_OVERWRITE = "main";
    return;
  }

  process.env.CDK_ENVIRONMENT = "dev";
  if (
    !process.env.CDK_BRANCH_OVERWRITE &&
    !process.env.BRANCH_NAME &&
    !process.env.GITHUB_REF_NAME
  ) {
    process.env.CDK_BRANCH_OVERWRITE = "main";
  } else if (!process.env.CDK_BRANCH_OVERWRITE && process.env.GITHUB_REF_NAME) {
    process.env.CDK_BRANCH_OVERWRITE = process.env.GITHUB_REF_NAME;
  }
}

export function createRunnerEnvironment(): RunnerEnvironment {
  const raw = process.env.CDK_ENVIRONMENT || "dev";
  const environment: "prod" | "dev" = raw === "prod" ? "prod" : "dev";
  const branch = getSanitizedBranch();
  const slug = environment === "prod" ? "prod" : branch ? `dev-${branch}` : "dev";

  return {
    environment,
    branch,
    slug,
    tableNames: {
      migrations: computeMigrationsTableName(environment, branch),
      samsData: computeSamsDataTableName(environment, branch),
      social: computeSocialTableName(environment, branch),
    },
  };
}
