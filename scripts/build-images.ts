#!/usr/bin/env bun
/**
 * Build responsive image variants from `app/content-assets/` into
 * `app/public/content-images/` (gitignored). Skips unchanged sources via mtime.
 *
 * Invoked automatically by the Vite plugin on `bun run dev` / `bun run build`.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { IMAGE_SIZES } from "../utils/image-config";
import {
  compressOriginal,
  generateJpegVariant,
  generateWebpVariant,
  getImageExtension,
} from "./image-utils";

const ROOT = join(import.meta.dirname, "..");
const SOURCE_ROOT = join(ROOT, "app/content-assets");
const OUTPUT_ROOT = join(ROOT, "app/public/content-images");
const MANIFEST_PATH = join(OUTPUT_ROOT, ".build-manifest.json");

const KIND_DIRS = ["members", "sponsors", "teams"] as const;

type ManifestEntry = {
  sourceMtimeMs: number;
  sourceHash: string;
};

type Manifest = Record<string, ManifestEntry>;

async function loadManifest(): Promise<Manifest> {
  if (!existsSync(MANIFEST_PATH)) return {};
  try {
    const raw = await readFile(MANIFEST_PATH, "utf8");
    return JSON.parse(raw) as Manifest;
  } catch {
    return {};
  }
}

async function saveManifest(manifest: Manifest): Promise<void> {
  await mkdir(OUTPUT_ROOT, { recursive: true });
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

async function hashFile(path: string): Promise<string> {
  const buffer = await readFile(path);
  return createHash("sha256").update(buffer).digest("hex");
}

async function listSourceImages(): Promise<string[]> {
  const files: string[] = [];
  for (const kind of KIND_DIRS) {
    const dir = join(SOURCE_ROOT, kind);
    if (!existsSync(dir)) continue;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = extname(entry.name).toLowerCase();
      if (![".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext)) continue;
      files.push(join(kind, entry.name));
    }
  }
  return files.sort();
}

function variantPaths(kind: string, filename: string): string[] {
  const base = basename(filename, extname(filename));
  const outDir = join(OUTPUT_ROOT, kind);
  const paths = [join(outDir, filename)];
  for (const size of IMAGE_SIZES) {
    paths.push(join(outDir, `${base}-${size}w.jpg`));
    paths.push(join(outDir, `${base}-${size}w.webp`));
  }
  return paths;
}

async function outputsExist(paths: string[]): Promise<boolean> {
  for (const path of paths) {
    if (!existsSync(path)) return false;
  }
  return true;
}

async function processImage(relativePath: string): Promise<void> {
  const sourcePath = join(SOURCE_ROOT, relativePath);
  const kind = relativePath.split("/")[0] ?? "";
  const filename = basename(relativePath);
  const outDir = join(OUTPUT_ROOT, kind);
  await mkdir(outDir, { recursive: true });

  const inputBuffer = await readFile(sourcePath);
  const input = new Uint8Array(inputBuffer);
  const extension = getImageExtension(filename);
  const base = basename(filename, extname(filename));

  if (extension === "gif") {
    await writeFile(join(outDir, filename), inputBuffer);
  } else {
    const compressed = await compressOriginal(input, extension);
    await writeFile(join(outDir, filename), compressed);
  }

  for (const size of IMAGE_SIZES) {
    const jpeg = await generateJpegVariant(input, size);
    const webp = await generateWebpVariant(input, size);
    await writeFile(join(outDir, `${base}-${size}w.jpg`), jpeg);
    await writeFile(join(outDir, `${base}-${size}w.webp`), webp);
  }
}

async function main(): Promise<void> {
  const started = Date.now();
  const manifest = await loadManifest();
  const sources = await listSourceImages();
  let built = 0;
  let skipped = 0;
  const nextManifest: Manifest = {};

  for (const relativePath of sources) {
    const sourcePath = join(SOURCE_ROOT, relativePath);
    const sourceStat = await stat(sourcePath);
    const sourceHash = await hashFile(sourcePath);
    const outputs = variantPaths(relativePath.split("/")[0] ?? "", basename(relativePath));
    const previous = manifest[relativePath];
    const unchanged =
      previous &&
      previous.sourceMtimeMs === sourceStat.mtimeMs &&
      previous.sourceHash === sourceHash &&
      (await outputsExist(outputs));

    if (unchanged) {
      nextManifest[relativePath] = previous;
      skipped += 1;
      continue;
    }

    console.log(`build-images: processing ${relativePath}`);
    await processImage(relativePath);
    nextManifest[relativePath] = {
      sourceMtimeMs: sourceStat.mtimeMs,
      sourceHash,
    };
    built += 1;
  }

  await saveManifest(nextManifest);
  console.log(
    `build-images: done in ${Date.now() - started}ms (${built} built, ${skipped} skipped, ${sources.length} sources)`,
  );
}

main().catch((error) => {
  console.error("build-images failed:", error);
  process.exit(1);
});
