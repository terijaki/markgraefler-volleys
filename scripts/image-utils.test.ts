/// <reference types="bun-types" />
import { describe, expect, it } from "vite-plus/test";
import {
  decodePngRgba,
  encodePngRgba,
  flattenPngOntoWhite,
  flattenRgbaOntoWhite,
  generateJpegVariant,
  generateWebpVariant,
} from "./image-utils";

const bunAvailable = typeof Bun !== "undefined";

describe("flattenPngOntoWhite", () => {
  it("composites transparent black onto white instead of leaving RGB black", () => {
    const transparentBlack = encodePngRgba(2, 1, Buffer.from([0, 0, 0, 0, 0, 0, 0, 128]));
    const flattened = flattenPngOntoWhite(transparentBlack);
    const { rgba } = decodePngRgba(flattened);

    // Fully transparent → white
    expect([...rgba.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    // 50% black over white → mid grey
    expect(rgba[4]).toBeGreaterThan(100);
    expect(rgba[4]).toBeLessThan(160);
    expect(rgba[7]).toBe(255);
  });

  it("leaves opaque pixels unchanged", () => {
    const opaque = Buffer.from([10, 20, 30, 255, 40, 50, 60, 255]);
    expect([...flattenRgbaOntoWhite(opaque)]).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
  });
});

describe.skipIf(!bunAvailable)("generateJpegVariant", () => {
  it("does not collapse a transparent black PNG into a solid black JPEG", async () => {
    const transparent = encodePngRgba(32, 32, Buffer.alloc(32 * 32 * 4, 0));
    const opaqueBlackPixels = Buffer.alloc(32 * 32 * 4);
    for (let i = 0; i < opaqueBlackPixels.length; i += 4) {
      opaqueBlackPixels[i + 3] = 255;
    }
    const opaqueWhitePixels = Buffer.alloc(32 * 32 * 4, 255);
    const opaqueBlack = encodePngRgba(32, 32, opaqueBlackPixels);
    const opaqueWhite = encodePngRgba(32, 32, opaqueWhitePixels);

    const jpegFromTransparent = await generateJpegVariant(new Uint8Array(transparent), 32);
    const jpegFromBlack = await generateJpegVariant(new Uint8Array(opaqueBlack), 32);
    const jpegFromWhite = await generateJpegVariant(new Uint8Array(opaqueWhite), 32);

    // Without flatten, transparent black encodes like opaque black.
    expect(Buffer.compare(jpegFromTransparent, jpegFromBlack)).not.toBe(0);
    // Flattened transparent should match an opaque white JPEG.
    expect(Buffer.compare(jpegFromTransparent, jpegFromWhite)).toBe(0);
  });
});

describe.skipIf(!bunAvailable)("generateWebpVariant", () => {
  it("preserves alpha for transparent PNG sources", async () => {
    const transparent = encodePngRgba(16, 16, Buffer.alloc(16 * 16 * 4, 0));
    const webp = await generateWebpVariant(new Uint8Array(transparent), 16);

    const roundTripPng = Buffer.from(await new Bun.Image(webp).png().buffer());
    const { rgba } = decodePngRgba(roundTripPng);
    expect(rgba[3]).toBe(0);
  });
});
