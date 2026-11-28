import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createLogger } from "./logger";

describe("createLogger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes JSON lines with level, service, and message", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const logger = createLogger("test-service");

    logger.info("hello");

    expect(info).toHaveBeenCalledOnce();
    const parsed = JSON.parse(String(info.mock.calls[0]?.[0])) as {
      level: string;
      service: string;
      message: string;
    };
    expect(parsed).toEqual({ level: "INFO", service: "test-service", message: "hello" });
  });

  it("includes optional extra object under extra key", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const logger = createLogger("worker");

    logger.error("failed", { code: 42 });

    const parsed = JSON.parse(String(error.mock.calls[0]?.[0])) as {
      extra: { code: number };
    };
    expect(parsed.extra).toEqual({ code: 42 });
  });
});
