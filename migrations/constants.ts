/** Filename pattern for migration modules (must match migration `id`). */
export const MIGRATION_FILENAME_PATTERN = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.ts$/;

export const MIGRATION_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Domain DynamoDB base names used to detect a provisioned application stack.
 * Computed via `lib/db/env.ts` helpers — these are the logical bases only.
 */
export const DOMAIN_TABLE_BASE_NAMES = ["sams-data", "mv-social"] as const;

export const MIGRATIONS_LEDGER_BASE_NAME = "migrations";

/** Non-dotted artifacts directory so GitHub Actions upload-artifact includes files. */
export const DEFAULT_MIGRATION_ARTIFACTS_DIR = "migration-artifacts";
