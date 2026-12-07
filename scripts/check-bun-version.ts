import { join } from "node:path";
import { collectBunVersionDrift, formatBunVersionDrift } from "../utils/bun-version";

const repoRoot = join(import.meta.dirname, "..");

try {
  const { canonical, drift } = collectBunVersionDrift(repoRoot);
  if (drift.length === 0) process.exit(0);
  console.error(formatBunVersionDrift(canonical, drift));
  process.exit(1);
} catch (error) {
  const message = error instanceof Error ? error.message : "Bun version check failed";
  console.error(message);
  process.exit(1);
}
