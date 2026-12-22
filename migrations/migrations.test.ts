import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "bun:test";
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { defineMigration, isDefinedMigration, type MigrationDocClient } from "./define-migration";
import * as discover from "./discover";
import { listMigrationModuleFilenames, loadMigrationFromFilename } from "./discover";
import { MIGRATION_FILENAME_PATTERN, MIGRATION_ID_PATTERN } from "./constants";
import {
  acquireMigrationLock,
  getLedgerItem,
  markMigrationDone,
  markMigrationFailed,
  markRunningMigrationDone,
  MigrationLedgerConflictError,
  resetRunningMigrationLock,
} from "./ledger";
import { evaluatePreDeployLedgerReadiness } from "./table-readiness";
import * as tableReadiness from "./table-readiness";
import {
  appendGithubStepSummary,
  buildMigrationSummaryMarkdown,
  formatStatsSummary,
} from "./summary";
import {
  MigrationLedgerDoneUnrecordedError,
  runDeployPhase,
  runLedgerRecovery,
  runSingleMigration,
} from "./runner";
import type { RunnerEnvironment } from "./resolve-runner-environment";

function createTestEnv(overrides?: Partial<RunnerEnvironment>): RunnerEnvironment {
  return {
    environment: "dev",
    branch: "test",
    slug: "dev-test",
    tableNames: {
      migrations: "migrations-dev-test",
      samsData: "sams-data-dev-test",
      social: "mv-social-dev-test",
    },
    ...overrides,
  };
}

describe("defineMigration", () => {
  it("requires reason for high-risk migrations", () => {
    expect(() =>
      defineMigration({
        id: "2026-01-01-sample",
        phase: "post-deploy",
        risk: "high",
        description: "Test",
        reason: "",
        dryRun: async () => ({ stats: {} }),
        apply: async () => ({ stats: {} }),
      }),
    ).toThrow(/reason is required/);
  });

  it("accepts low-risk migrations without reason", () => {
    const migration = defineMigration({
      id: "2026-01-01-expand",
      phase: "pre-deploy",
      risk: "low",
      description: "Expand",
      dryRun: async () => ({ stats: { scanned: 0 } }),
      apply: async () => ({ stats: { updated: 0 } }),
    });
    expect(isDefinedMigration(migration)).toBe(true);
  });

  it("accepts high-risk migrations with a non-empty reason", () => {
    const migration = defineMigration({
      id: "2026-01-01-contract",
      phase: "post-deploy",
      risk: "high",
      description: "Contract",
      reason: "Removes deprecated attribute; rollback by re-backfill from backup",
      dryRun: async () => ({ stats: {} }),
      apply: async () => ({ stats: {} }),
    });
    expect(isDefinedMigration(migration)).toBe(true);
  });
});

describe("migration contract (repository)", () => {
  it("has no duplicate migration ids and valid modules when present", async () => {
    const filenames = await listMigrationModuleFilenames();
    const ids = new Set<string>();

    // Empty migrations/ is valid — runner and contract still pass.
    expect(Array.isArray(filenames)).toBe(true);

    for (const filename of filenames) {
      expect(filename).toMatch(MIGRATION_FILENAME_PATTERN);
      const idFromFilename = filename.replace(/\.ts$/, "");
      expect(idFromFilename).toMatch(MIGRATION_ID_PATTERN);
      expect(ids.has(idFromFilename)).toBe(false);
      ids.add(idFromFilename);

      const { migration } = await loadMigrationFromFilename(filename);
      expect(isDefinedMigration(migration)).toBe(true);
      expect(migration.id).toBe(idFromFilename);
      if (migration.risk === "high") {
        expect(migration.reason.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe("ledger locking", () => {
  const tableName = "test-migrations";
  let store: Record<string, Record<string, unknown>>;

  function createMockDocClient(): MigrationDocClient & {
    send: ReturnType<typeof vi.fn>;
  } {
    return {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const key = command.input.Key?.migrationId as string;
          const item = store[key];
          return { Item: item };
        }
        if (command instanceof PutCommand) {
          const item = command.input.Item as Record<string, unknown>;
          const migrationId = item.migrationId as string;
          const existing = store[migrationId];
          const status = existing?.status as string | undefined;
          const expression = command.input.ConditionExpression ?? "";
          if (expression.includes("attribute_not_exists")) {
            if (existing && status !== "failed") {
              throw new ConditionalCheckFailedException({
                message: "conditional",
                $metadata: {},
              });
            }
          }
          store[migrationId] = { ...item };
          return {};
        }
        if (command instanceof UpdateCommand) {
          const migrationId = command.input.Key?.migrationId as string;
          const existing = store[migrationId];
          if (!existing) {
            throw new Error("missing");
          }
          const values = command.input.ExpressionAttributeValues ?? {};
          if (values[":done"]) {
            const { error: _removedError, failedAt: _removedFailedAt, ...rest } = existing;
            store[migrationId] = {
              ...rest,
              status: "done",
              appliedAt: values[":appliedAt"],
              stats: values[":stats"],
            };
          }
          if (values[":failed"]) {
            store[migrationId] = {
              ...existing,
              status: "failed",
              failedAt: values[":failedAt"],
              error: values[":error"],
            };
          }
          return {};
        }
        throw new Error("unexpected command");
      }),
    };
  }

  beforeEach(() => {
    store = {};
  });

  it("skips when migration is already done", async () => {
    store["2026-01-01-a"] = { migrationId: "2026-01-01-a", status: "done" };
    const docClient = createMockDocClient();
    const lock = await acquireMigrationLock(docClient, tableName, {
      migrationId: "2026-01-01-a",
      phase: "post-deploy",
      risk: "low",
      startedAt: new Date().toISOString(),
    });
    expect(lock).toEqual({ outcome: "already-done" });
  });

  it("blocks when migration is running", async () => {
    store["2026-01-01-a"] = { migrationId: "2026-01-01-a", status: "running" };
    const docClient = createMockDocClient();
    const lock = await acquireMigrationLock(docClient, tableName, {
      migrationId: "2026-01-01-a",
      phase: "post-deploy",
      risk: "low",
      startedAt: new Date().toISOString(),
    });
    expect(lock).toEqual({ outcome: "blocked-running" });
  });

  it("retries after failed status", async () => {
    store["2026-01-01-a"] = { migrationId: "2026-01-01-a", status: "failed" };
    const docClient = createMockDocClient();
    const lock = await acquireMigrationLock(docClient, tableName, {
      migrationId: "2026-01-01-a",
      phase: "post-deploy",
      risk: "low",
      startedAt: new Date().toISOString(),
    });
    expect(lock).toEqual({ outcome: "acquired" });
    expect((await getLedgerItem(docClient, tableName, "2026-01-01-a"))?.status).toBe("running");
  });

  it("marks done and failed", async () => {
    store["2026-01-01-a"] = {
      migrationId: "2026-01-01-a",
      status: "running",
    };
    const sent: UpdateCommand[] = [];
    const docClient = createMockDocClient();
    const originalSend = docClient.send.bind(docClient);
    docClient.send = vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
      if (command instanceof UpdateCommand) sent.push(command);
      return originalSend(command);
    });
    await markMigrationDone(docClient, tableName, "2026-01-01-a", {
      appliedAt: "t1",
      stats: { updated: 1 },
    });
    expect(store["2026-01-01-a"]?.status).toBe("done");
    expect(sent[0]?.input.UpdateExpression).toContain("REMOVE #err, failedAt");
    expect(sent[0]?.input.ExpressionAttributeNames).toEqual({
      "#status": "status",
      "#err": "error",
    });

    store["2026-01-01-b"] = { migrationId: "2026-01-01-b", status: "running" };
    await markMigrationFailed(docClient, tableName, "2026-01-01-b", {
      failedAt: "t2",
      error: "boom",
    });
    expect(store["2026-01-01-b"]?.status).toBe("failed");
    expect(sent[1]?.input.ExpressionAttributeNames).toEqual({
      "#status": "status",
      "#err": "error",
    });
  });

  it("markMigrationDone clears a prior error field when retrying after failure", async () => {
    store["2026-01-01-retry"] = {
      migrationId: "2026-01-01-retry",
      status: "running",
      error: "previous attempt",
      failedAt: "t0",
    };
    const docClient = createMockDocClient();
    await markMigrationDone(docClient, tableName, "2026-01-01-retry", {
      appliedAt: "t1",
      stats: { updated: 2 },
    });
    expect(store["2026-01-01-retry"]).toEqual({
      migrationId: "2026-01-01-retry",
      status: "done",
      appliedAt: "t1",
      stats: { updated: 2 },
    });
    const updateCommand = docClient.send.mock.calls
      .map((call) => call[0])
      .find((command) => command instanceof UpdateCommand);
    expect(updateCommand).toBeInstanceOf(UpdateCommand);
    if (!(updateCommand instanceof UpdateCommand)) {
      throw new Error("expected UpdateCommand");
    }
    expect(updateCommand.input.UpdateExpression).toContain("REMOVE #err");
    expect(updateCommand.input.ExpressionAttributeNames?.["#err"]).toBe("error");
  });
});

describe("pre-deploy readiness", () => {
  it("no-ops on fresh stack without ledger", () => {
    expect(
      evaluatePreDeployLedgerReadiness({
        migrationsTableExists: false,
        domainTablesExist: false,
        preDeployMigrationCount: 0,
      }).action,
    ).toBe("no-op");
  });

  it("fails on production/shared-dev when domain tables exist but ledger is missing with migrations registered", () => {
    expect(
      evaluatePreDeployLedgerReadiness({
        migrationsTableExists: false,
        domainTablesExist: true,
        preDeployMigrationCount: 1,
        ephemeralPrBranchStack: false,
      }),
    ).toEqual({
      action: "fail",
      reason: expect.stringContaining("ledger table is missing"),
    });
  });

  it("no-ops on ephemeral PR branch stacks when domain tables exist but ledger is missing", () => {
    expect(
      evaluatePreDeployLedgerReadiness({
        migrationsTableExists: false,
        domainTablesExist: true,
        preDeployMigrationCount: 1,
        ephemeralPrBranchStack: true,
      }),
    ).toEqual({
      action: "no-op",
      reason:
        "Ephemeral branch stack does not have the migrations ledger table yet; skipping pre-deploy until CDK creates it",
    });
  });
});

describe("summary markdown", () => {
  it("appends consecutive GitHub step summaries without overwriting", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "migration-gh-summary-"));
    const summaryPath = path.join(dir, "step-summary.md");
    const previous = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = summaryPath;
    try {
      appendGithubStepSummary("## pre-deploy\n\npre body\n");
      appendGithubStepSummary("## post-deploy\n\npost body\n");
      const content = readFileSync(summaryPath, "utf8");
      expect(content).toContain("## pre-deploy");
      expect(content).toContain("## post-deploy");
      expect(content.indexOf("pre-deploy")).toBeLessThan(content.indexOf("post-deploy"));
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, "GITHUB_STEP_SUMMARY");
      } else {
        process.env.GITHUB_STEP_SUMMARY = previous;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("renders a stats table", () => {
    const md = buildMigrationSummaryMarkdown({
      title: "Test",
      environmentSlug: "prod",
      phase: "post-deploy",
      rows: [
        {
          migrationId: "2026-01-01-a",
          phase: "post-deploy",
          risk: "low",
          mode: "apply",
          status: "done",
          statsSummary: formatStatsSummary({ updated: 3 }),
        },
      ],
    });
    expect(md).toContain("updated=3");
    expect(md).toContain("2026-01-01-a");
  });
});

describe("runSingleMigration", () => {
  it("creates artifactsDir before dryRun runs", async () => {
    const artifactsDir = mkdtempSync(path.join(tmpdir(), "migration-artifacts-"));
    const dryRun = vi.fn(async (ctx: { artifactsDir: string | undefined }) => {
      expect(ctx.artifactsDir).toBe(artifactsDir);
      expect(existsSync(artifactsDir)).toBe(true);
      return { stats: {} };
    });
    const migration = defineMigration({
      id: "2026-01-01-artifacts",
      phase: "post-deploy",
      risk: "low",
      description: "artifacts test",
      dryRun,
      apply: async () => ({ stats: {} }),
    });
    try {
      await runSingleMigration({
        migration,
        mode: "dry-run",
        env: createTestEnv(),
        docClient: { send: vi.fn() },
        dynamoClient: new DynamoDBClient({}),
        migrationsTableName: "ledger",
        artifactsDir,
      });
      expect(dryRun).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(artifactsDir, { recursive: true, force: true });
    }
  });

  it("refuses concurrent apply when ledger shows running", async () => {
    const migration = defineMigration({
      id: "2026-01-01-concurrent",
      phase: "post-deploy",
      risk: "low",
      description: "noop",
      dryRun: async () => ({ stats: {} }),
      apply: async () => ({ stats: { updated: 1 } }),
    });

    const store: Record<string, Record<string, unknown>> = {
      "2026-01-01-concurrent": { migrationId: "2026-01-01-concurrent", status: "running" },
    };

    const docClient: MigrationDocClient = {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const key = command.input.Key?.migrationId as string;
          return { Item: store[key] };
        }
        throw new Error("unexpected");
      }),
    };

    const result = await runSingleMigration({
      migration,
      mode: "apply",
      env: createTestEnv(),
      docClient,
      dynamoClient: new DynamoDBClient({}),
      migrationsTableName: "ledger",
    });

    expect(result.exitCode).toBe(1);
    expect(result.row.status).toBe("blocked-running");
  });

  it("retries a transient ledger done write after a successful apply", async () => {
    const apply = vi.fn(async () => ({ stats: { updated: 1 } }));
    const migration = defineMigration({
      id: "2026-01-01-done-retry",
      phase: "post-deploy",
      risk: "low",
      description: "apply succeeds",
      dryRun: async () => ({ stats: {} }),
      apply,
    });

    const store: Record<string, Record<string, unknown>> = {};
    let doneAttempts = 0;
    const docClient: MigrationDocClient = {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const key = command.input.Key?.migrationId as string;
          return { Item: store[key] };
        }
        if (command instanceof PutCommand) {
          const item = command.input.Item as Record<string, unknown>;
          store[item.migrationId as string] = { ...item };
          return {};
        }
        if (command instanceof UpdateCommand) {
          const values = command.input.ExpressionAttributeValues ?? {};
          if (values[":failed"]) {
            throw new Error("unexpected failed mark");
          }
          if (values[":done"]) {
            doneAttempts += 1;
            if (doneAttempts < 3) {
              throw new Error("transient ledger write");
            }
            const migrationId = command.input.Key?.migrationId as string;
            store[migrationId] = {
              ...store[migrationId],
              status: "done",
              stats: values[":stats"],
            };
            return {};
          }
        }
        throw new Error("unexpected command");
      }),
    };

    const result = await runSingleMigration({
      migration,
      mode: "apply",
      env: createTestEnv(),
      docClient,
      dynamoClient: new DynamoDBClient({}),
      migrationsTableName: "ledger",
      ledgerDoneRetryDelayMs: 0,
    });

    expect(apply).toHaveBeenCalledTimes(1);
    expect(doneAttempts).toBe(3);
    expect(result.exitCode).toBe(0);
    expect(result.row.status).toBe("done");
    expect(store["2026-01-01-done-retry"]?.status).toBe("done");
  });

  it("leaves the ledger running when apply succeeded but marking done still fails", async () => {
    const apply = vi.fn(async () => ({ stats: { updated: 1 } }));
    const migration = defineMigration({
      id: "2026-01-01-done-write",
      phase: "post-deploy",
      risk: "low",
      description: "apply succeeds",
      dryRun: async () => ({ stats: {} }),
      apply,
    });

    const store: Record<string, Record<string, unknown>> = {};
    let failedMarks = 0;
    const docClient: MigrationDocClient = {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const key = command.input.Key?.migrationId as string;
          return { Item: store[key] };
        }
        if (command instanceof PutCommand) {
          const item = command.input.Item as Record<string, unknown>;
          store[item.migrationId as string] = { ...item };
          return {};
        }
        if (command instanceof UpdateCommand) {
          const values = command.input.ExpressionAttributeValues ?? {};
          if (values[":failed"]) {
            failedMarks += 1;
            throw new Error("unexpected failed mark");
          }
          if (values[":done"]) {
            throw new Error("ledger write failed");
          }
        }
        throw new Error("unexpected command");
      }),
    };

    await expect(
      runSingleMigration({
        migration,
        mode: "apply",
        env: createTestEnv(),
        docClient,
        dynamoClient: new DynamoDBClient({}),
        migrationsTableName: "ledger",
        ledgerDoneRetryDelayMs: 0,
      }),
    ).rejects.toBeInstanceOf(MigrationLedgerDoneUnrecordedError);

    expect(apply).toHaveBeenCalledTimes(1);
    expect(failedMarks).toBe(0);
    expect(store["2026-01-01-done-write"]?.status).toBe("running");
  });

  it("marks the ledger failed only when apply itself throws", async () => {
    const migration = defineMigration({
      id: "2026-01-01-apply-fail",
      phase: "post-deploy",
      risk: "low",
      description: "apply fails",
      dryRun: async () => ({ stats: {} }),
      apply: async () => {
        throw new Error("apply boom");
      },
    });

    const store: Record<string, Record<string, unknown>> = {};
    const docClient: MigrationDocClient = {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const key = command.input.Key?.migrationId as string;
          return { Item: store[key] };
        }
        if (command instanceof PutCommand) {
          const item = command.input.Item as Record<string, unknown>;
          store[item.migrationId as string] = { ...item };
          return {};
        }
        if (command instanceof UpdateCommand) {
          const migrationId = command.input.Key?.migrationId as string;
          const values = command.input.ExpressionAttributeValues ?? {};
          if (values[":done"]) {
            throw new Error("unexpected done mark");
          }
          if (values[":failed"]) {
            store[migrationId] = {
              ...store[migrationId],
              status: "failed",
              error: values[":error"],
            };
            return {};
          }
        }
        throw new Error("unexpected command");
      }),
    };

    const result = await runSingleMigration({
      migration,
      mode: "apply",
      env: createTestEnv(),
      docClient,
      dynamoClient: new DynamoDBClient({}),
      migrationsTableName: "ledger",
    });

    expect(result.exitCode).toBe(1);
    expect(result.row.status).toBe("failed");
    expect(store["2026-01-01-apply-fail"]?.status).toBe("failed");
  });
});

describe("stuck lock recovery", () => {
  const tableName = "test-migrations";

  function createStrictLedgerClient(
    store: Record<string, Record<string, unknown>>,
  ): MigrationDocClient {
    return {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const key = command.input.Key?.migrationId as string;
          return { Item: store[key] };
        }
        if (command instanceof UpdateCommand) {
          const migrationId = command.input.Key?.migrationId as string;
          const existing = store[migrationId];
          const values = command.input.ExpressionAttributeValues ?? {};
          if (!existing || existing.status !== "running" || existing.migrationId !== migrationId) {
            throw new ConditionalCheckFailedException({
              message: "conditional",
              $metadata: {},
            });
          }
          if (values[":migrationId"] && values[":migrationId"] !== migrationId) {
            throw new ConditionalCheckFailedException({
              message: "conditional",
              $metadata: {},
            });
          }
          if (values[":done"]) {
            store[migrationId] = {
              ...existing,
              status: "done",
              appliedAt: values[":appliedAt"],
              stats: values[":stats"],
            };
            return {};
          }
          if (values[":failed"]) {
            store[migrationId] = {
              ...existing,
              status: "failed",
              failedAt: values[":failedAt"],
              error: values[":error"],
            };
            return {};
          }
        }
        throw new Error("unexpected command");
      }),
    };
  }

  it("reset-lock moves a running lock to failed", async () => {
    const store = {
      "2026-01-01-stuck": {
        migrationId: "2026-01-01-stuck",
        status: "running",
      },
    };
    const docClient = createStrictLedgerClient(store);
    await resetRunningMigrationLock(docClient, tableName, "2026-01-01-stuck", {
      failedAt: "t1",
      error: "operator reset",
    });
    expect(store["2026-01-01-stuck"]?.status).toBe("failed");
  });

  it("mark-done finalizes a running lock", async () => {
    const store = {
      "2026-01-01-stuck": {
        migrationId: "2026-01-01-stuck",
        status: "running",
      },
    };
    const docClient = createStrictLedgerClient(store);
    await markRunningMigrationDone(docClient, tableName, "2026-01-01-stuck", {
      appliedAt: "t1",
      stats: { updated: 1 },
    });
    expect(store["2026-01-01-stuck"]?.status).toBe("done");
  });

  it("refuses reset-lock and mark-done when status is not running", async () => {
    const store = {
      "2026-01-01-done": { migrationId: "2026-01-01-done", status: "done" },
      "2026-01-01-failed": { migrationId: "2026-01-01-failed", status: "failed" },
    };
    const docClient = createStrictLedgerClient(store);

    await expect(
      resetRunningMigrationLock(docClient, tableName, "2026-01-01-done", {
        failedAt: "t1",
        error: "nope",
      }),
    ).rejects.toBeInstanceOf(MigrationLedgerConflictError);
    await expect(
      markRunningMigrationDone(docClient, tableName, "2026-01-01-failed", {
        appliedAt: "t1",
        stats: {},
      }),
    ).rejects.toBeInstanceOf(MigrationLedgerConflictError);
    await expect(
      resetRunningMigrationLock(docClient, tableName, "2026-01-01-missing", {
        failedAt: "t1",
        error: "nope",
      }),
    ).rejects.toBeInstanceOf(MigrationLedgerConflictError);

    expect(store["2026-01-01-done"]?.status).toBe("done");
    expect(store["2026-01-01-failed"]?.status).toBe("failed");
  });

  it("unlock recovery requires confirm and does not clear a non-running lock", async () => {
    const store = {
      "2026-01-01-stuck": { migrationId: "2026-01-01-stuck", status: "running" },
      "2026-01-01-done": { migrationId: "2026-01-01-done", status: "done" },
    };
    const docClient = createStrictLedgerClient(store);

    const unconfirmed = await runLedgerRecovery({
      migrationId: "2026-01-01-stuck",
      mode: "unlock",
      confirm: "wrong-id",
      docClient,
      migrationsTableName: tableName,
    });
    expect(unconfirmed.exitCode).toBe(1);
    expect(store["2026-01-01-stuck"]?.status).toBe("running");

    const recovered = await runLedgerRecovery({
      migrationId: "2026-01-01-stuck",
      mode: "unlock",
      confirm: "2026-01-01-stuck",
      docClient,
      migrationsTableName: tableName,
    });
    expect(recovered.exitCode).toBe(0);
    expect(store["2026-01-01-stuck"]?.status).toBe("failed");

    const refused = await runLedgerRecovery({
      migrationId: "2026-01-01-done",
      mode: "mark-done",
      confirm: "2026-01-01-done",
      docClient,
      migrationsTableName: tableName,
    });
    expect(refused.exitCode).toBe(1);
    expect(store["2026-01-01-done"]?.status).toBe("done");
  });

  it("normal apply still refuses a running lock instead of clearing it", async () => {
    const apply = vi.fn(async () => ({ stats: { updated: 1 } }));
    const migration = defineMigration({
      id: "2026-01-01-still-running",
      phase: "post-deploy",
      risk: "low",
      description: "noop",
      dryRun: async () => ({ stats: {} }),
      apply,
    });
    const store = {
      "2026-01-01-still-running": {
        migrationId: "2026-01-01-still-running",
        status: "running",
      },
    };

    const result = await runSingleMigration({
      migration,
      mode: "apply",
      env: createTestEnv(),
      docClient: createStrictLedgerClient(store),
      dynamoClient: new DynamoDBClient({}),
      migrationsTableName: tableName,
    });

    expect(apply).not.toHaveBeenCalled();
    expect(result.row.status).toBe("blocked-running");
    expect(store["2026-01-01-still-running"]?.status).toBe("running");
  });
});

describe("runDeployPhase", () => {
  it("stops the phase when a migration fails without running later ones", async () => {
    const applySecond = vi.fn(async () => ({ stats: { updated: 1 } }));
    const env = createTestEnv();

    const ledgerStore: Record<string, Record<string, unknown>> = {};
    const docClient: MigrationDocClient = {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const migrationId = command.input.Key?.migrationId as string;
          return { Item: ledgerStore[migrationId] };
        }
        if (command instanceof PutCommand) {
          const item = command.input.Item as Record<string, unknown>;
          const migrationId = item.migrationId as string;
          ledgerStore[migrationId] = { ...item };
          return {};
        }
        if (command instanceof UpdateCommand) {
          const migrationId = command.input.Key?.migrationId as string;
          const existing = ledgerStore[migrationId];
          const values = command.input.ExpressionAttributeValues ?? {};
          if (values[":failed"]) {
            ledgerStore[migrationId] = {
              ...existing,
              status: "failed",
            };
          }
          if (values[":done"]) {
            ledgerStore[migrationId] = {
              ...existing,
              status: "done",
              stats: values[":stats"],
            };
          }
          return {};
        }
        throw new Error("unexpected command");
      }),
    };

    const loadSpy = vi.spyOn(discover, "loadAllMigrations").mockResolvedValue([
      {
        filename: "2026-01-01-fail.ts",
        migration: defineMigration({
          id: "2026-01-01-fail",
          phase: "post-deploy",
          risk: "low",
          description: "fail",
          dryRun: async () => ({ stats: {} }),
          apply: async () => {
            throw new Error("boom");
          },
        }),
      },
      {
        filename: "2026-01-02-next.ts",
        migration: defineMigration({
          id: "2026-01-02-next",
          phase: "post-deploy",
          risk: "low",
          description: "next",
          dryRun: async () => ({ stats: {} }),
          apply: applySecond,
        }),
      },
    ]);
    const tableSpy = vi.spyOn(tableReadiness, "dynamoTableExists").mockResolvedValue(true);
    const domainSpy = vi.spyOn(tableReadiness, "anyDomainTableExists").mockResolvedValue(true);

    const artifactsDir = mkdtempSync(path.join(tmpdir(), "migration-phase-"));
    try {
      const result = await runDeployPhase({
        phase: "post-deploy",
        env,
        autoApplyOnlyLowRisk: true,
        dynamoClient: new DynamoDBClient({}),
        docClient,
        artifactsDir,
      });

      expect(applySecond).not.toHaveBeenCalled();
      expect(result.exitCode).toBe(1);
      expect(result.markdown).toContain("Stopped post-deploy phase");
      expect(result.rows).toHaveLength(1);
      expect(existsSync(path.join(artifactsDir, "post-deploy-summary.json"))).toBe(true);
    } finally {
      loadSpy.mockRestore();
      tableSpy.mockRestore();
      domainSpy.mockRestore();
      rmSync(artifactsDir, { recursive: true, force: true });
    }
  });

  it("skips high-risk migrations when autoApplyOnlyLowRisk is set", async () => {
    const applyHigh = vi.fn(async () => ({ stats: { updated: 1 } }));
    const applyLow = vi.fn(async () => ({ stats: { updated: 2 } }));
    const env = createTestEnv();
    const ledgerStore: Record<string, Record<string, unknown>> = {};
    const docClient: MigrationDocClient = {
      send: vi.fn(async (command: GetCommand | PutCommand | UpdateCommand) => {
        if (command instanceof GetCommand) {
          const migrationId = command.input.Key?.migrationId as string;
          return { Item: ledgerStore[migrationId] };
        }
        if (command instanceof PutCommand) {
          const item = command.input.Item as Record<string, unknown>;
          ledgerStore[item.migrationId as string] = { ...item };
          return {};
        }
        if (command instanceof UpdateCommand) {
          const migrationId = command.input.Key?.migrationId as string;
          const values = command.input.ExpressionAttributeValues ?? {};
          ledgerStore[migrationId] = {
            ...ledgerStore[migrationId],
            status: values[":done"] ? "done" : "failed",
            stats: values[":stats"],
          };
          return {};
        }
        throw new Error("unexpected");
      }),
    };

    const loadSpy = vi.spyOn(discover, "loadAllMigrations").mockResolvedValue([
      {
        filename: "2026-01-01-high.ts",
        migration: defineMigration({
          id: "2026-01-01-high",
          phase: "post-deploy",
          risk: "high",
          description: "high",
          reason: "destructive contract step",
          dryRun: async () => ({ stats: {} }),
          apply: applyHigh,
        }),
      },
      {
        filename: "2026-01-02-low.ts",
        migration: defineMigration({
          id: "2026-01-02-low",
          phase: "post-deploy",
          risk: "low",
          description: "low",
          dryRun: async () => ({ stats: {} }),
          apply: applyLow,
        }),
      },
    ]);
    const tableSpy = vi.spyOn(tableReadiness, "dynamoTableExists").mockResolvedValue(true);
    const domainSpy = vi.spyOn(tableReadiness, "anyDomainTableExists").mockResolvedValue(true);
    const artifactsDir = mkdtempSync(path.join(tmpdir(), "migration-skip-high-"));

    try {
      const result = await runDeployPhase({
        phase: "post-deploy",
        env,
        autoApplyOnlyLowRisk: true,
        dynamoClient: new DynamoDBClient({}),
        docClient,
        artifactsDir,
      });

      expect(applyHigh).not.toHaveBeenCalled();
      expect(applyLow).toHaveBeenCalledTimes(1);
      expect(result.exitCode).toBe(0);
      expect(result.rows.some((row) => row.status === "manual-required")).toBe(true);
    } finally {
      loadSpy.mockRestore();
      tableSpy.mockRestore();
      domainSpy.mockRestore();
      rmSync(artifactsDir, { recursive: true, force: true });
    }
  });
});
