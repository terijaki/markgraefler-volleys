import { describe, expect, it } from "vite-plus/test";
import { IMAGE_VARIANTS } from "@utils/image-config";
import {
  CONTENT_IMAGES_PUBLIC_PREFIX,
  contentImageBasename,
  contentImageOriginalUrl,
  contentImageVariantUrl,
} from "./images";

describe("contentImageVariantUrl", () => {
  it("returns WebP variant URLs that preserve alpha-capable formats", () => {
    expect(contentImageVariantUrl("sponsors", "spielzeit-ninja.png")).toBe(
      `${CONTENT_IMAGES_PUBLIC_PREFIX}/sponsors/spielzeit-ninja-800w.webp`,
    );
    expect(contentImageVariantUrl("members", "marko.bogicevic.jpg", IMAGE_VARIANTS.sm)).toBe(
      `${CONTENT_IMAGES_PUBLIC_PREFIX}/members/marko.bogicevic-480w.webp`,
    );
    expect(contentImageVariantUrl("teams", "herren1.png", IMAGE_VARIANTS.lg)).toBe(
      `${CONTENT_IMAGES_PUBLIC_PREFIX}/teams/herren1-1200w.webp`,
    );
  });

  it("strips any source extension when building the basename", () => {
    expect(contentImageBasename("logo.PNG")).toBe("logo");
    expect(contentImageOriginalUrl("sponsors", "spielzeit-ninja.png")).toBe(
      `${CONTENT_IMAGES_PUBLIC_PREFIX}/sponsors/spielzeit-ninja.png`,
    );
  });
});
