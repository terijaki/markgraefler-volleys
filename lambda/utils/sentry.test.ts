import { afterEach, describe, expect, it, vi } from "vite-plus/test";

describe("lambda/utils/sentry", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("does not enable captureConsoleIntegration (avoid duplicate events with wrapHandler)", async () => {
    const { Sentry } = await import("./sentry");
    const integrations = Sentry.getClient()?.getOptions().integrations ?? [];
    const integrationNames = integrations.map((integration) => integration.name);
    expect(integrationNames).not.toContain("CaptureConsole");
  });
});
