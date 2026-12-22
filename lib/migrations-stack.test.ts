import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Match, Template } from "aws-cdk-lib/assertions";
import { MigrationsStack } from "./migrations-stack";
import { createTestApp } from "./test-helpers";

beforeEach(() => {
  process.env.CDK_ENVIRONMENT = "dev";
  process.env.CDK_BRANCH_OVERWRITE = "main";
});

afterEach(() => {
  Reflect.deleteProperty(process.env, "CDK_ENVIRONMENT");
  process.env.CDK_BRANCH_OVERWRITE = "main";
});

describe("MigrationsStack", () => {
  it("creates a branch-scoped ledger table in development", () => {
    const app = createTestApp();
    const stack = new MigrationsStack(app, "TestStack", {
      env: {
        account: "123456789012",
        region: "eu-central-1",
      },
      stackProps: {
        environment: "dev",
        branch: "feature-xyz",
      },
    });

    const template = Template.fromStack(stack);

    template.resourceCountIs("AWS::DynamoDB::Table", 1);
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "migrations-dev-feature-xyz",
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: Match.arrayWith([
        Match.objectLike({ AttributeName: "migrationId", KeyType: "HASH" }),
      ]),
    });

    template.hasOutput("MigrationsTableName", {
      Value: "migrations-dev-feature-xyz",
    });

    expect(stack.migrationsTableName).toBe("migrations-dev-feature-xyz");
  });

  it("retains the ledger table in production", () => {
    const app = createTestApp();
    const stack = new MigrationsStack(app, "TestStack", {
      stackProps: {
        environment: "prod",
        branch: "",
      },
    });

    const template = Template.fromStack(stack);

    template.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "migrations-prod",
      DeletionProtectionEnabled: true,
    });

    template.hasResource("AWS::DynamoDB::Table", {
      DeletionPolicy: "Retain",
      UpdateReplacePolicy: "Retain",
    });

    expect(stack.migrationsTableName).toBe("migrations-prod");
  });
});
