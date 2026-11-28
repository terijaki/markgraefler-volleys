import { afterEach, describe, expect, it } from "vite-plus/test";
import { resolveSentryEnvironment } from "./sentry-environment";

describe("resolveSentryEnvironment", () => {
  const previousCdk = process.env.CDK_ENVIRONMENT;
  const previousNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (previousCdk === undefined) {
      Reflect.deleteProperty(process.env, "CDK_ENVIRONMENT");
    } else {
      process.env.CDK_ENVIRONMENT = previousCdk;
    }
    if (previousNodeEnv === undefined) {
      Reflect.deleteProperty(process.env, "NODE_ENV");
    } else {
      process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it("returns CDK_ENVIRONMENT when set", () => {
    process.env.CDK_ENVIRONMENT = "prod";
    process.env.NODE_ENV = "production";
    expect(resolveSentryEnvironment()).toBe("prod");
  });

  it("defaults to dev when CDK_ENVIRONMENT is unset", () => {
    Reflect.deleteProperty(process.env, "CDK_ENVIRONMENT");
    process.env.NODE_ENV = "production";
    expect(resolveSentryEnvironment()).toBe("dev");
  });
});
