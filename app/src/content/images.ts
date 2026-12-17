import { IMAGE_VARIANTS, type ImageSize } from "@utils/image-config";

export const CONTENT_IMAGES_PUBLIC_PREFIX = "/content-images" as const;

export type ContentImageKind = "members" | "sponsors" | "teams";

/** Strip file extension from a source asset filename. */
export function contentImageBasename(filename: string): string {
  return filename.replace(/\.[^.]+$/, "");
}

/**
 * Public URL for a generated responsive WebP variant.
 * Source files live in `app/content-assets/<kind>/`; build writes variants to
 * `app/public/content-images/<kind>/`. WebP preserves alpha transparency
 * (unlike JPEG) and is typically smaller.
 */
export function contentImageVariantUrl(
  kind: ContentImageKind,
  sourceFilename: string,
  width: ImageSize = IMAGE_VARIANTS.md,
): string {
  const base = contentImageBasename(sourceFilename);
  return `${CONTENT_IMAGES_PUBLIC_PREFIX}/${kind}/${base}-${width}w.webp`;
}

export function contentImageOriginalUrl(kind: ContentImageKind, sourceFilename: string): string {
  return `${CONTENT_IMAGES_PUBLIC_PREFIX}/${kind}/${sourceFilename}`;
}
