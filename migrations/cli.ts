import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { dynamoDocumentClientOptions } from "@/lib/db/client";
import { DEFAULT_MIGRATION_ARTIFACTS_DIR } from "./constants";
import { loadAllMigrations } from "./discover";
import type { MigrationPhase, MigrationRisk } from "./define-migration";
import {
  applyRunnerStageToProcessEnv,
  createRunnerEnvironment,
  type RunnerStageInput,
} from "./resolve-runner-environment";
import {
  ensureMigrationArtifactsDir,
  MigrationLedgerDoneUnrecordedError,
  resolveArtifactsDir,
  runDeployPhase,
  runLedgerRecovery,
  runSingleMigration,
  type LedgerRecoveryMode,
} from "./runner";
import { resolveMigrationsTableName } from "./table-readiness";
import {
  appendGithubStepSummary,
  buildMigrationSummaryMarkdown,
  writeMigrationArtifactJson,
} from "./summary";

function printUsage(): void {
  console.error(`Usage:
  bun migrations/cli.ts --phase <pre-deploy|post-deploy> --mode apply --risk low
  bun migrations/cli.ts --mode <dry-run|apply> --id <YYYY-MM-DD-slug> [--risk low|high] [--stage dev|prod]
  bun migrations/cli.ts --mode <reset-lock|unlock|mark-done> --id <YYYY-MM-DD-slug> --confirm <YYYY-MM-DD-slug> [--stage dev|prod]

Flags:
  --phase   pre-deploy | post-deploy   (deploy-phase mode; auto-runs low-risk only)
  --mode    dry-run | apply | reset-lock | unlock | mark-done
  --risk    low | high                 (deploy-phase defaults to low; required filter for high-risk single runs in CI)
  --id      migration id               (targeted single-migration run)
  --confirm migration id               (required for reset-lock, unlock, and mark-done; must equal --id)
  --stage   dev | prod                 (single-migration target; optional)`);
}

function parseArgs(argv: string[]): Map<string, string> {
  const args = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token?.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      console.error(`Missing value for --${key}`);
      process.exit(1);
    }
    args.set(key, value);
    index += 1;
  }
  return args;
}

function parsePhase(value: string | undefined): MigrationPhase | undefined {
  if (value === "pre-deploy" || value === "post-deploy") return value;
  return undefined;
}

function parseMode(value: string | undefined): "dry-run" | "apply" | undefined {
  if (value === "dry-run" || value === "apply") return value;
  return undefined;
}

function parseRecoveryMode(value: string | undefined): LedgerRecoveryMode | undefined {
  if (value === "reset-lock" || value === "unlock" || value === "mark-done") return value;
  return undefined;
}

function parseRisk(value: string | undefined): MigrationRisk | undefined {
  if (value === "low" || value === "high") return value;
  return undefined;
}

function parseStage(value: string | undefined): RunnerStageInput | undefined {
  if (value === "dev" || value === "prod") return value;
  return undefined;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const phase = parsePhase(args.get("phase"));
  const mode = parseMode(args.get("mode"));
  const recoveryMode = parseRecoveryMode(args.get("mode"));
  const risk = parseRisk(args.get("risk"));
  const migrationId = args.get("id");
  const confirm = args.get("confirm") ?? "";
  const stage = parseStage(args.get("stage"));

  const artifactsDir = resolveArtifactsDir(process.env.MIGRATION_ARTIFACTS_DIR);
  process.env.MIGRATION_ARTIFACTS_DIR ??= DEFAULT_MIGRATION_ARTIFACTS_DIR;

  // Deploy-phase: --phase + --mode apply (risk defaults to low; high never auto-runs)
  if (phase && !migrationId) {
    if (mode !== "apply") {
      console.error("Deploy-phase runs require --mode apply");
      printUsage();
      process.exit(1);
    }
    if (risk === "high") {
      console.error(
        "High-risk migrations must not auto-run in deploy workflows. Use --id with workflow_dispatch.",
      );
      process.exit(1);
    }

    const env = createRunnerEnvironment();
    const result = await runDeployPhase({
      phase,
      env,
      autoApplyOnlyLowRisk: true,
      riskFilter: risk ?? "low",
      gitSha: process.env.GITHUB_SHA,
      artifactsDir,
    });
    process.exit(result.exitCode);
  }

  if (migrationId && recoveryMode) {
    if (stage) {
      applyRunnerStageToProcessEnv(stage);
    }
    const env = createRunnerEnvironment();
    const dynamoClient = new DynamoDBClient({});
    const docClient = DynamoDBDocumentClient.from(dynamoClient, dynamoDocumentClientOptions);
    const migrationsTableName = resolveMigrationsTableName(env);
    await ensureMigrationArtifactsDir(artifactsDir);

    const result = await runLedgerRecovery({
      migrationId,
      mode: recoveryMode,
      confirm,
      docClient,
      migrationsTableName,
    });

    const title = `DynamoDB migration ${migrationId} (${recoveryMode})`;
    const markdown = buildMigrationSummaryMarkdown({
      title,
      environmentSlug: env.slug,
      rows: [result.row],
    });
    appendGithubStepSummary(markdown);
    writeMigrationArtifactJson(artifactsDir, `${migrationId}-${recoveryMode}-summary.json`, {
      title,
      environmentSlug: env.slug,
      generatedAt: new Date().toISOString(),
      exitCode: result.exitCode,
      rows: [result.row],
    });
    process.exit(result.exitCode);
  }

  // Single migration: --mode + --id
  if (migrationId && mode) {
    if (stage) {
      applyRunnerStageToProcessEnv(stage);
    }
    const env = createRunnerEnvironment();
    const migrations = await loadAllMigrations();
    const match = migrations.find((entry) => entry.migration.id === migrationId);
    if (!match) {
      console.error(`Unknown migration id: ${migrationId}`);
      process.exit(1);
    }

    if (risk && match.migration.risk !== risk) {
      console.error(
        `Migration ${migrationId} has risk "${match.migration.risk}" but --risk ${risk} was requested`,
      );
      process.exit(1);
    }

    const dynamoClient = new DynamoDBClient({});
    const docClient = DynamoDBDocumentClient.from(dynamoClient, dynamoDocumentClientOptions);
    const migrationsTableName = resolveMigrationsTableName(env);
    await ensureMigrationArtifactsDir(artifactsDir);

    try {
      const result = await runSingleMigration({
        migration: match.migration,
        mode,
        env,
        docClient,
        dynamoClient,
        migrationsTableName,
        artifactsDir,
        gitSha: process.env.GITHUB_SHA,
      });

      const title = `DynamoDB migration ${migrationId} (${mode})`;
      const markdown = buildMigrationSummaryMarkdown({
        title,
        environmentSlug: env.slug,
        rows: [result.row],
      });
      appendGithubStepSummary(markdown);
      writeMigrationArtifactJson(artifactsDir, `${migrationId}-${mode}-summary.json`, {
        title,
        environmentSlug: env.slug,
        phase: match.migration.phase,
        generatedAt: new Date().toISOString(),
        exitCode: result.exitCode,
        rows: [result.row],
      });
      process.exit(result.exitCode);
    } catch (error) {
      if (error instanceof MigrationLedgerDoneUnrecordedError) {
        console.error(error.message);
        process.exit(1);
      }
      throw error;
    }
  }

  printUsage();
  process.exit(1);
}

if (import.meta.main) {
  await main();
}
