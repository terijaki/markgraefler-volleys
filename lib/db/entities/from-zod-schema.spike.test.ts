import { describe, expect, it } from "vite-plus/test";

/**
 * Spike gate: tracks dynamodb-toolbox `fromZodSchema` viability with this repo's Zod v4 install.
 * Entity schemas remain manual; see `lib/db/FROM_ZOD_SCHEMA.md`.
 */
describe("fromZodSchema spike (Zod v4 compatibility)", () => {
  it("loads fromZodSchema when dynamodb-toolbox supports Zod v4 (>= 2.11.2)", async () => {
    const { fromZodSchema } = await import("dynamodb-toolbox/schema/actions/fromZodSchema");
    expect(fromZodSchema).toBeTypeOf("function");
  });
});
