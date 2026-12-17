/// <reference types="bun-types" />
/**
 * Bun.Image helpers for build-time content image resizing.
 * Moved from lambda/content/image-utils.ts (CMS image processor removed).
 */

import { crc32, deflateSync, inflateSync } from "node:zlib";
import {
  IMAGE_QUALITY,
  MAX_DECODE_PIXELS,
  MAX_ORIGINAL_SIZE,
  bytesToMB,
} from "../utils/image-config";

export type ImageExtension = "jpg" | "png" | "gif" | "webp";

export function getImageExtension(filename: string): ImageExtension {
  const extension = filename.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
  if (extension === "png" || extension === "gif" || extension === "webp") {
    return extension;
  }
  return "jpg";
}

export function getContentTypeForExtension(extension: ImageExtension): string {
  switch (extension) {
    case "png":
      return "image/png";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    default:
      return "image/jpeg";
  }
}

/** Compress original to fit within MAX_ORIGINAL_SIZE, preserving format (except GIF). */
export async function compressOriginal(
  input: Uint8Array,
  extension: Exclude<ImageExtension, "gif">,
): Promise<Buffer> {
  let quality = 85;
  let lastBuffer: Buffer | undefined;

  while (quality >= 50) {
    const pipeline = new Bun.Image(input, {
      maxPixels: MAX_DECODE_PIXELS,
      autoOrient: true,
    }).resize(2400, undefined, { fit: "inside", withoutEnlargement: true });

    if (extension === "png") {
      lastBuffer = Buffer.from(await pipeline.png({ compressionLevel: 9 }).buffer());
    } else if (extension === "webp") {
      lastBuffer = Buffer.from(await pipeline.webp({ quality }).buffer());
    } else {
      lastBuffer = Buffer.from(await pipeline.jpeg({ quality }).buffer());
    }

    if (lastBuffer.length <= MAX_ORIGINAL_SIZE) {
      return lastBuffer;
    }

    if (extension === "png") {
      console.warn(
        `PNG original still exceeds limit of ${bytesToMB(MAX_ORIGINAL_SIZE, 0)}MB (${lastBuffer.length} bytes)`,
      );
      return lastBuffer;
    }

    quality -= 5;
  }

  console.warn(
    `Original image still exceeds limit of ${bytesToMB(MAX_ORIGINAL_SIZE, 0)}MB at quality 50 (${lastBuffer?.length ?? 0} bytes)`,
  );
  return lastBuffer ?? Buffer.from(input);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit non-interlaced RGBA PNG (color type 6) to raw pixels.
 * Bun.Image `.png()` output matches this shape.
 */
export function decodePngRgba(png: Uint8Array): { width: number; height: number; rgba: Buffer } {
  const buf = Buffer.from(png);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("Invalid PNG signature");
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatParts: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) {
      throw new Error("Truncated PNG chunk");
    }
    const data = buf.subarray(dataStart, dataEnd);

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8] ?? 0;
      colorType = data[9] ?? 0;
      interlace = data[12] ?? 0;
    } else if (type === "IDAT") {
      idatParts.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4;
  }

  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(
      `Unsupported PNG for flatten (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`,
    );
  }
  if (width <= 0 || height <= 0) {
    throw new Error("Invalid PNG dimensions");
  }

  const compressed = Buffer.concat(idatParts);
  const raw = inflateSync(compressed);
  const bytesPerPixel = 4;
  const stride = width * bytesPerPixel;
  const expected = height * (1 + stride);
  if (raw.length !== expected) {
    throw new Error(`Unexpected PNG raw size ${raw.length} (expected ${expected})`);
  }

  const rgba = Buffer.alloc(height * stride);
  let prevRow = Buffer.alloc(stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    const filter = raw[rowStart] ?? 0;
    const src = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    const dest = Buffer.alloc(stride);

    for (let i = 0; i < stride; i++) {
      const x = src[i] ?? 0;
      const a = i >= bytesPerPixel ? (dest[i - bytesPerPixel] ?? 0) : 0;
      const b = prevRow[i] ?? 0;
      const c = i >= bytesPerPixel ? (prevRow[i - bytesPerPixel] ?? 0) : 0;

      let value: number;
      switch (filter) {
        case 0:
          value = x;
          break;
        case 1:
          value = (x + a) & 0xff;
          break;
        case 2:
          value = (x + b) & 0xff;
          break;
        case 3:
          value = (x + Math.floor((a + b) / 2)) & 0xff;
          break;
        case 4:
          value = (x + paethPredictor(a, b, c)) & 0xff;
          break;
        default:
          throw new Error(`Unsupported PNG filter type ${filter}`);
      }
      dest[i] = value;
    }

    dest.copy(rgba, y * stride);
    prevRow = dest;
  }

  return { width, height, rgba };
}

/** Encode raw RGBA pixels as a filter-None 8-bit RGBA PNG. */
export function encodePngRgba(width: number, height: number, rgba: Buffer): Buffer {
  const stride = width * 4;
  if (rgba.length !== height * stride) {
    throw new Error("RGBA buffer size does not match dimensions");
  }

  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rawRow = y * (1 + stride);
    raw[rawRow] = 0; // filter None
    rgba.copy(raw, rawRow + 1, y * stride, y * stride + stride);
  }

  const compressed = deflateSync(raw);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  function chunk(type: string, data: Buffer): Buffer {
    const typeBuf = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", compressed),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Composite RGBA onto an opaque white background.
 * Bun.Image JPEG encoding drops alpha; without this, transparent black pixels
 * become opaque black.
 */
export function flattenRgbaOntoWhite(rgba: Buffer): Buffer {
  const out = Buffer.alloc(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = (rgba[i + 3] ?? 0) / 255;
    const inv = 1 - alpha;
    out[i] = Math.round((rgba[i] ?? 0) * alpha + 255 * inv);
    out[i + 1] = Math.round((rgba[i + 1] ?? 0) * alpha + 255 * inv);
    out[i + 2] = Math.round((rgba[i + 2] ?? 0) * alpha + 255 * inv);
    out[i + 3] = 255;
  }
  return out;
}

/** Flatten a Bun.Image-style RGBA PNG onto white (for JPEG-safe encoding). */
export function flattenPngOntoWhite(png: Uint8Array): Buffer {
  const { width, height, rgba } = decodePngRgba(png);
  return encodePngRgba(width, height, flattenRgbaOntoWhite(rgba));
}

/**
 * Generate a JPEG variant resized to the given width.
 * Transparent sources are flattened onto white first — Bun.Image's `.jpeg()`
 * has no background option in bun@1.4.4, so RGBA→JPEG would otherwise become
 * opaque black wherever RGB was (0,0,0) and shape lived in alpha.
 */
export async function generateJpegVariant(input: Uint8Array, width: number): Promise<Buffer> {
  const resizedPng = Buffer.from(
    await new Bun.Image(input, {
      maxPixels: MAX_DECODE_PIXELS,
      autoOrient: true,
    })
      .resize(width)
      .png()
      .buffer(),
  );
  const flattened = flattenPngOntoWhite(resizedPng);

  return Buffer.from(
    await new Bun.Image(flattened, {
      maxPixels: MAX_DECODE_PIXELS,
      autoOrient: true,
    })
      .jpeg({ quality: IMAGE_QUALITY })
      .buffer(),
  );
}

/** Generate a WebP variant resized to the given width. */
export async function generateWebpVariant(input: Uint8Array, width: number): Promise<Buffer> {
  const pipeline = new Bun.Image(input, {
    maxPixels: MAX_DECODE_PIXELS,
    autoOrient: true,
  })
    .resize(width)
    .webp({ quality: IMAGE_QUALITY });

  return Buffer.from(await pipeline.buffer());
}
