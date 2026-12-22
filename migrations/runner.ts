import {
  DynamoDBClient,
  type DynamoDBClient as DynamoDBClientType,
} from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { mkdir } from "node:fs/promises";
import { dynamoDocumentClientOptions } from "@/lib/db/client";
import { DEFAULT_MIGRATION_ARTIFACTS_DIR } from "./constants";
import { loadAllMigrations } from "./discover";
import type {
  DefinedMigration,
  MigrationContext,
  MigrationPhase,
  MigrationRisk,
  MigrationStats,
} from "./define-migration";
import {
  acquireMigrationLock,
  getLedgerItem,
  markMigrationDone,
  markMigrationFailed,
  markRunningMigrationDone,
  MigrationLedgerConflictError,
  resetRunningMigrationLock,
  type MigrationDocClient,
} from "./ledger";
import type { RunnerEnvironment } from "./resolve-runner-environment";
import {
  appendGithubStepSummary,
  buildMigrationSummaryMarkdown,
  formatStatsSummary,
  writeMigrationArtifactJson,
  type MigrationResultRow,
} from "./summary";
import {
  anyDomainTableExists,
  dynamoTableExists,
  evaluatePreDeployLedgerReadiness,
  isEphemeralPrBranchStack,
  resolveMigrationsTableName,
} from "./table-readiness";

export type MigrationRunnerLogger = MigrationContext["logger"];

const defaultLogger: MigrationRunnerLogger = {
  info: (message, extra) => console.log(extra ? `${message} ${JSON.stringify(extra)}` : message),
  warn: (message, extra) => console.warn(extra ? `${message} ${JSON.stringify(extra)}` : message),
  error: (message, extra) => console.error(extra ? `${message} ${JSON.stringify(extra)}` : message),
};

export type RunSingleMigrationOptions = {
  migration: DefinedMigration;
  mode: "dry-run" | "apply";
  env: RunnerEnvironment;
  docClient: MigrationDocClient;
  dynamoClient: DynamoDBClientType;
  migrationsTableName: string;
  logger?: MigrationRunnerLogger;
  artifactsDir?: string;
  gitSha?: string;
  /** Delay between ledger `done` retries. Tests pass `0`. */
  ledgerDoneRetryDelayMs?: number;
};

export const MIGRATION_LEDGER_DONE_ATTEMPTS = 3;

export class MigrationLedgerDoneUnrecordedError extends Error {
  readonly migrationId: string;

  constructor(migrationId: string, lastError: string) {
    super(
      `Migration ${migrationId} applied successfully, but recording ledger status done failed after ${MIGRATION_LEDGER_DONE_ATTEMPTS} attempts. The ledger entry remains running so apply will not be retried automatically. Verify whether the data changes are complete, then recover explicitly with --mode mark-done (if apply finished) or --mode reset-lock (if apply should be retried). Last ledger error: ${lastError}`,
    );
    this.name = "MigrationLedgerDoneUnrecordedError";
    this.migrationId = migrationId;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function markMigrationDoneWithRetry(
  options: RunSingleMigrationOptions,
  migrationId: string,
  stats: MigrationStats,
): Promise<void> {
  const delayMs = options.ledgerDoneRetryDelayMs ?? 100;
  let lastError = "unknown ledger error";

  for (let attempt = 1; attempt <= MIGRATION_LEDGER_DONE_ATTEMPTS; attempt += 1) {
    try {
      await markMigrationDone(options.docClient, options.migrationsTableName, migrationId, {
        appliedAt: new Date().toISOString(),
        stats,
      });
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      const current = await getLedgerItem(
        options.docClient,
        options.migrationsTableName,
        migrationId,
      );
      if (current?.status === "done") {
        return;
      }
      if (attempt < MIGRATION_LEDGER_DONE_ATTEMPTS && delayMs > 0) {
        await sleep(delayMs * 2 ** (attempt - 1));
      }
    }
  }

  throw new MigrationLedgerDoneUnrecordedError(migrationId, lastError);
}

export type RunSingleMigrationResult = {
  row: MigrationResultRow;
  exitCode: number;
};

function createMigrationContext(
  options: Omit<
    RunSingleMigrationOptions,
    "migration" | "mode" | "dynamoClient" | "migrationsTableName"
  >,
): MigrationContext {
  const logger = options.logger ?? defaultLogger;
  return {
    docClient: options.docClient,
    environment: options.env.environment,
    branch: options.env.branch,
    tableNames: options.env.tableNames,
    logger,
    artifactsDir: options.artifactsDir,
  };
}

export async function runSingleMigration(
  options: RunSingleMigrationOptions,
): Promise<RunSingleMigrationResult> {
  const logger = options.logger ?? defaultLogger;
  const { migration } = options;
  await ensureMigrationArtifactsDir(options.artifactsDir ?? process.env.MIGRATION_ARTIFACTS_DIR);
  const handler = options.mode === "dry-run" ? migration.dryRun : migration.apply;

  if (options.mode === "dry-run") {
    const result = await handler(createMigrationContext(options));
    return {
      exitCode: 0,
      row: {
        migrationId: migration.id,
        phase: migration.phase,
        risk: migration.risk,
        mode: "dry-run",
        status: "ok",
        statsSummary: formatStatsSummary(result.stats),
      },
    };
  }

  const startedAt = new Date().toISOString();
  const lock = await acquireMigrationLock(options.docClient, options.migrationsTableName, {
    migrationId: migration.id,
    phase: migration.phase,
    risk: migration.risk,
    gitSha: options.gitSha,
    startedAt,
  });

  if (lock.outcome === "already-done") {
    logger.info(`Migration ${migration.id} already applied — skipping`);
    return {
      exitCode: 0,
      row: {
        migrationId: migration.id,
        phase: migration.phase,
        risk: migration.risk,
        mode: "apply",
        status: "already-done",
        statsSummary: "—",
      },
    };
  }

  if (lock.outcome === "blocked-running") {
    const message = `Migration ${migration.id} is already running (ledger lock). Refuse to run twice.`;
    logger.error(message);
    return {
      exitCode: 1,
      row: {
        migrationId: migration.id,
        phase: migration.phase,
        risk: migration.risk,
        mode: "apply",
        status: "blocked-running",
        statsSummary: "—",
      },
    };
  }

  let result: Awaited<ReturnType<DefinedMigration["apply"]>>;
  try {
    result = await migration.apply(createMigrationContext(options));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      await markMigrationFailed(options.docClient, options.migrationsTableName, migration.id, {
        failedAt: new Date().toISOString(),
        error: message,
      });
    } catch (markError) {
      logger.warn(`Could not mark migration ${migration.id} as failed`, {
        markError: markError instanceof Error ? markError.message : String(markError),
      });
    }
    logger.error(`Migration ${migration.id} failed`, { error: message });
    return {
      exitCode: 1,
      row: {
        migrationId: migration.id,
        phase: migration.phase,
        risk: migration.risk,
        mode: "apply",
        status: "failed",
        statsSummary: message,
      },
    };
  }

  try {
    await markMigrationDoneWithRetry(options, migration.id, result.stats);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(message);
    throw error instanceof MigrationLedgerDoneUnrecordedError
      ? error
      : new MigrationLedgerDoneUnrecordedError(migration.id, message);
  }

  return {
    exitCode: 0,
    row: {
      migrationId: migration.id,
      phase: migration.phase,
      risk: migration.risk,
      mode: "apply",
      status: "done",
      statsSummary: formatStatsSummary(result.stats),
    },
  };
}

export type RunDeployPhaseOptions = {
  phase: MigrationPhase;
  env: RunnerEnvironment;
  /** When true, high-risk migrations are skipped (deploy workflow). */
  autoApplyOnlyLowRisk: boolean;
  riskFilter?: MigrationRisk;
  dynamoClient?: DynamoDBClientType;
  docClient?: MigrationDocClient;
  logger?: MigrationRunnerLogger;
  artifactsDir?: string;
  gitSha?: string;
};

export type RunDeployPhaseResult = {
  exitCode: number;
  rows: MigrationResultRow[];
  markdown: string;
};

export async function ensureMigrationArtifactsDir(artifactsDir: string | undefined): Promise<void> {
  if (!artifactsDir) return;
  await mkdir(artifactsDir, { recursive: true });
}

export function resolveArtifactsDir(explicit?: string): string {
  return explicit ?? process.env.MIGRATION_ARTIFACTS_DIR ?? DEFAULT_MIGRATION_ARTIFACTS_DIR;
}

export async function runDeployPhase(
  options: RunDeployPhaseOptions,
): Promise<RunDeployPhaseResult> {
  const logger = options.logger ?? defaultLogger;
  const dynamoClient = options.dynamoClient ?? new DynamoDBClient({});
  const docClient =
    options.docClient ?? DynamoDBDocumentClient.from(dynamoClient, dynamoDocumentClientOptions);

  const artifactsDir = resolveArtifactsDir(options.artifactsDir);
  await ensureMigrationArtifactsDir(artifactsDir);

  const migrationsTableName = resolveMigrationsTableName(options.env);
  const migrationsTableExists = await dynamoTableExists(dynamoClient, migrationsTableName);
  const domainTablesExist = await anyDomainTableExists(dynamoClient, options.env);

  const allMigrations = await loadAllMigrations();
  let phaseMigrations = allMigrations
    .map((entry) => entry.migration)
    .filter((migration) => migration.phase === options.phase);

  if (options.riskFilter) {
    phaseMigrations = phaseMigrations.filter((migration) => migration.risk === options.riskFilter);
  }

  if (options.phase === "pre-deploy") {
    const readiness = evaluatePreDeployLedgerReadiness({
      migrationsTableExists,
      domainTablesExist,
      preDeployMigrationCount: phaseMigrations.length,
      ephemeralPrBranchStack: isEphemeralPrBranchStack(options.env),
    });
    if (readiness.action === "no-op") {
      const markdown = buildMigrationSummaryMarkdown({
        title: "DynamoDB migrations (pre-deploy)",
        environmentSlug: options.env.slug,
        phase: options.phase,
        rows: [],
        notes: [readiness.reason],
      });
      logger.info(readiness.reason);
      appendGithubStepSummary(markdown);
      writeMigrationArtifactJson(artifactsDir, `${options.phase}-summary.json`, {
        title: "DynamoDB migrations (pre-deploy)",
        environmentSlug: options.env.slug,
        phase: options.phase,
        generatedAt: new Date().toISOString(),
        exitCode: 0,
        rows: [],
        notes: [readiness.reason],
      });
      return { exitCode: 0, rows: [], markdown };
    }
    if (readiness.action === "fail") {
      logger.error(readiness.reason);
      const markdown = buildMigrationSummaryMarkdown({
        title: "DynamoDB migrations (pre-deploy)",
        environmentSlug: options.env.slug,
        phase: options.phase,
        rows: [],
        notes: [readiness.reason],
      });
      appendGithubStepSummary(markdown);
      writeMigrationArtifactJson(artifactsDir, `${options.phase}-summary.json`, {
        title: "DynamoDB migrations (pre-deploy)",
        environmentSlug: options.env.slug,
        phase: options.phase,
        generatedAt: new Date().toISOString(),
        exitCode: 1,
        rows: [],
        notes: [readiness.reason],
      });
      return { exitCode: 1, rows: [], markdown };
    }
  }

  if (!migrationsTableExists) {
    const reason = `Migrations ledger table ${migrationsTableName} does not exist`;
    // Post-deploy on a brand-new stack should not fail: the table was just created by CDK.
    // Pre-deploy already handled above; post-deploy without a table is an error on prod/shared-dev.
    if (options.phase === "post-deploy" && isEphemeralPrBranchStack(options.env)) {
      const note = `${reason}; skipping post-deploy on ephemeral branch stack`;
      logger.warn(note);
      const markdown = buildMigrationSummaryMarkdown({
        title: `DynamoDB migrations (${options.phase})`,
        environmentSlug: options.env.slug,
        phase: options.phase,
        rows: [],
        notes: [note],
      });
      appendGithubStepSummary(markdown);
      writeMigrationArtifactJson(artifactsDir, `${options.phase}-summary.json`, {
        title: `DynamoDB migrations (${options.phase})`,
        environmentSlug: options.env.slug,
        phase: options.phase,
        generatedAt: new Date().toISOString(),
        exitCode: 0,
        rows: [],
        notes: [note],
      });
      return { exitCode: 0, rows: [], markdown };
    }

    logger.error(reason);
    const markdown = buildMigrationSummaryMarkdown({
      title: `DynamoDB migrations (${options.phase})`,
      environmentSlug: options.env.slug,
      phase: options.phase,
      rows: [],
      notes: [reason],
    });
    appendGithubStepSummary(markdown);
    writeMigrationArtifactJson(artifactsDir, `${options.phase}-summary.json`, {
      title: `DynamoDB migrations (${options.phase})`,
      environmentSlug: options.env.slug,
      phase: options.phase,
      generatedAt: new Date().toISOString(),
      exitCode: 1,
      rows: [],
      notes: [reason],
    });
    return { exitCode: 1, rows: [], markdown };
  }

  const rows: MigrationResultRow[] = [];
  const notes: string[] = [];
  let exitCode = 0;

  for (const migration of phaseMigrations) {
    if (options.autoApplyOnlyLowRisk && migration.risk === "high") {
      notes.push(
        `Skipped high-risk migration \`${migration.id}\` (manual workflow_dispatch dry-run → owner approval → apply)`,
      );
      rows.push({
        migrationId: migration.id,
        phase: migration.phase,
        risk: migration.risk,
        mode: "skipped",
        status: "manual-required",
        statsSummary: "—",
      });
      continue;
    }

    try {
      const result = await runSingleMigration({
        migration,
        mode: "apply",
        env: options.env,
        docClient,
        dynamoClient,
        migrationsTableName,
        logger,
        artifactsDir,
        gitSha: options.gitSha ?? process.env.GITHUB_SHA,
      });
      rows.push(result.row);
      if (result.exitCode !== 0) {
        exitCode = result.exitCode;
        notes.push(
          `Stopped ${options.phase} phase after migration \`${migration.id}\` failed; later migrations in this phase were not run.`,
        );
        break;
      }
    } catch (error) {
      if (!(error instanceof MigrationLedgerDoneUnrecordedError)) {
        throw error;
      }
      exitCode = 1;
      rows.push({
        migrationId: migration.id,
        phase: migration.phase,
        risk: migration.risk,
        mode: "apply",
        status: "done-unrecorded",
        statsSummary: error.message,
      });
      notes.push(error.message);
      notes.push(
        `Stopped ${options.phase} phase after migration \`${migration.id}\` left the ledger in running; later migrations in this phase were not run.`,
      );
      break;
    }
  }

  const markdown = buildMigrationSummaryMarkdown({
    title: `DynamoDB migrations (${options.phase})`,
    environmentSlug: options.env.slug,
    phase: options.phase,
    rows,
    notes: notes.length > 0 ? notes : undefined,
  });
  appendGithubStepSummary(markdown);
  writeMigrationArtifactJson(artifactsDir, `${options.phase}-summary.json`, {
    title: `DynamoDB migrations (${options.phase})`,
    environmentSlug: options.env.slug,
    phase: options.phase,
    generatedAt: new Date().toISOString(),
    exitCode,
    rows,
    notes: notes.length > 0 ? notes : undefined,
  });
  return { exitCode, rows, markdown };
}

export type LedgerRecoveryMode = "reset-lock" | "unlock" | "mark-done";

export async function runLedgerRecovery(options: {
  migrationId: string;
  mode: LedgerRecoveryMode;
  confirm: string;
  docClient: MigrationDocClient;
  migrationsTableName: string;
  logger?: MigrationRunnerLogger;
}): Promise<RunSingleMigrationResult> {
  const logger = options.logger ?? defaultLogger;
  const summaryMode = options.mode;
  if (options.confirm !== options.migrationId) {
    const message = `Recovery mode ${options.mode} requires --confirm to equal --id ${options.migrationId}`;
    logger.error(message);
    return {
      exitCode: 1,
      row: {
        migrationId: options.migrationId,
        phase: "recovery",
        risk: "high",
        mode: summaryMode,
        status: "confirm-required",
        statsSummary: message,
      },
    };
  }

  try {
    if (options.mode === "mark-done") {
      const existing = await getLedgerItem(
        options.docClient,
        options.migrationsTableName,
        options.migrationId,
      );
      await markRunningMigrationDone(
        options.docClient,
        options.migrationsTableName,
        options.migrationId,
        {
          appliedAt: new Date().toISOString(),
          stats: existing?.stats ?? {},
        },
      );
    } else {
      await resetRunningMigrationLock(
        options.docClient,
        options.migrationsTableName,
        options.migrationId,
        {
          failedAt: new Date().toISOString(),
          error: `Operator ${options.mode}: cleared stuck running lock after verifying apply state`,
        },
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(message);
    return {
      exitCode: 1,
      row: {
        migrationId: options.migrationId,
        phase: "recovery",
        risk: "high",
        mode: summaryMode,
        status: "refused",
        statsSummary: message,
      },
    };
  }

  const status = options.mode === "mark-done" ? "done" : "failed";
  logger.info(`Ledger recovery ${options.mode} completed for ${options.migrationId}`);
  return {
    exitCode: 0,
    row: {
      migrationId: options.migrationId,
      phase: "recovery",
      risk: "high",
      mode: summaryMode,
      status,
      statsSummary: "—",
    },
  };
}

export { MigrationLedgerConflictError };
