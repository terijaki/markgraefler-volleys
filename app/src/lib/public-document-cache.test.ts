import { describe, expect, it } from "vite-plus/test";
import { publicHomeCacheControl } from "./public-document-cache";

describe("publicHomeCacheControl", () => {
  it("caches homepage GETs at the edge", () => {
    expect(publicHomeCacheControl("GET", "/")).toBe(
      "public, max-age=0, s-maxage=600, stale-while-revalidate=86400",
    );
  });

  it("leaves other requests alone", () => {
    expect(publicHomeCacheControl("GET", "/teams")).toBeNull();
    expect(publicHomeCacheControl("POST", "/")).toBeNull();
  });
});
