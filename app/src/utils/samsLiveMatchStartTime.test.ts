import { describe, expect, it } from "vite-plus/test";
import { resolveSamsLiveMatchStartTimeMs } from "./samsLiveMatchStartTime";

describe("resolveSamsLiveMatchStartTimeMs", () => {
  it("returns undefined for invalid match dates", () => {
    expect(resolveSamsLiveMatchStartTimeMs({ matchDate: "not-a-date", matchTime: "19:00" })).toBe(
      undefined,
    );
  });

  it("returns undefined when match time is missing", () => {
    expect(resolveSamsLiveMatchStartTimeMs({ matchDate: "2026-03-15" })).toBe(undefined);
  });

  it("returns undefined for invalid match time", () => {
    expect(resolveSamsLiveMatchStartTimeMs({ matchDate: "2026-03-15", matchTime: "25:99" })).toBe(
      undefined,
    );
  });

  it("combines date and time in Europe/Berlin", () => {
    const ms = resolveSamsLiveMatchStartTimeMs({
      matchDate: "2026-03-15",
      matchTime: "19:30",
    });
    expect(ms).toBeDefined();
    expect(
      resolveSamsLiveMatchStartTimeMs({
        matchDate: "2026-03-15",
        matchTime: "20:30",
      }),
    ).toBeGreaterThan(ms!);
  });
});
