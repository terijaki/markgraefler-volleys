import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@webapp/server/functions/sams", () => ({
  listSamsTeamsFn: vi.fn(),
}));

describe("tryListSamsTeamsForRoute", () => {
  it("returns empty teams when SAMS storage is unavailable", async () => {
    const { listSamsTeamsFn } = await import("@webapp/server/functions/sams");
    vi.mocked(listSamsTeamsFn).mockRejectedValueOnce(new Error("ddb unavailable"));

    const { tryListSamsTeamsForRoute } = await import("./sams-loader-fallback");
    const result = await tryListSamsTeamsForRoute();

    expect(result.teams).toEqual([]);
    expect(result.items).toEqual([]);
  });
});
