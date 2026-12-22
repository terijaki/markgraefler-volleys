import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "bun:test";
import { computeMailInboundBucketName } from "./mail-env";
import { MailStack } from "./mail-stack";
import { createTestApp } from "./test-helpers";

const testEnv = {
  account: "123456789012",
  region: "eu-central-1",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getPolicyStatements(template: Template): Array<Record<string, unknown>> {
  const policies = template.findResources("AWS::IAM::Policy");

  return Object.values(policies).flatMap((policy) => {
    const properties = isRecord(policy) ? policy.Properties : undefined;
    const policyDocument = isRecord(properties) ? properties.PolicyDocument : undefined;
    const statements = isRecord(policyDocument) ? policyDocument.Statement : undefined;

    if (!statements) {
      return [];
    }

    if (Array.isArray(statements)) {
      return statements.filter(isRecord);
    }

    if (isRecord(statements)) {
      return [statements];
    }

    return [];
  });
}

function findSesForwardStatement(template: Template): Record<string, unknown> | undefined {
  const statements = getPolicyStatements(template);

  return statements.find((statement) => {
    const action = statement.Action;
    const actions = Array.isArray(action) ? action : [action];
    return actions.includes("ses:SendEmail") && actions.includes("ses:SendRawEmail");
  });
}

function findSsmStatement(template: Template): Record<string, unknown> | undefined {
  const statements = getPolicyStatements(template);

  return statements.find((statement) => {
    const action = statement.Action;
    const actions = Array.isArray(action) ? action : [action];
    return actions.includes("ssm:GetParametersByPath") || actions.includes("ssm:GetParameter");
  });
}

function collectStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

function findKmsDecryptStatement(template: Template): Record<string, unknown> | undefined {
  const statements = getPolicyStatements(template);

  return statements.find((statement) => {
    const action = statement.Action;
    const actions = Array.isArray(action) ? action : [action];
    return actions.includes("kms:Decrypt");
  });
}

describe("MailStack", () => {
  it("grants mail-forward Lambda both SES send permissions", () => {
    const app = createTestApp();
    const stack = new MailStack(app, "TestMailStack", {
      env: testEnv,
      stackProps: {
        environment: "dev",
        branch: "feature-x",
      },
    });

    const template = Template.fromStack(stack);

    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(["ses:SendEmail", "ses:SendRawEmail"]),
          }),
        ]),
      },
    });
  });

  it("grants SSM read for member private emails and omits DynamoDB content table access", () => {
    const app = createTestApp();
    const stack = new MailStack(app, "TestMailStackSsm", {
      env: testEnv,
      stackProps: {
        environment: "dev",
        branch: "feature-x",
      },
    });

    const template = Template.fromStack(stack);
    const ssmStatement = findSsmStatement(template);
    expect(ssmStatement).toBeDefined();
    const ssmArnStrings = collectStrings(ssmStatement?.Resource);
    expect(ssmArnStrings.some((arn) => arn.endsWith("parameter/mv/dev/member-emails"))).toBe(true);
    expect(ssmArnStrings.some((arn) => arn.endsWith("parameter/mv/dev/member-emails/*"))).toBe(
      true,
    );

    const kmsStatement = findKmsDecryptStatement(template);
    expect(kmsStatement).toBeDefined();
    expect(JSON.stringify(kmsStatement?.Resource)).toContain(
      "arn:aws:kms:eu-central-1:123456789012:key/*",
    );
    expect(kmsStatement?.Condition).toEqual({
      StringEquals: {
        "kms:ViaService": "ssm.eu-central-1.amazonaws.com",
      },
    });

    const serialized = JSON.stringify(template.toJSON());
    expect(serialized).not.toContain("AWS::DynamoDB::Table");
    expect(serialized).not.toContain("CONTENT_TABLE_NAME");
  });

  it("targets the dev SES identity in development", () => {
    const app = createTestApp();
    const stack = new MailStack(app, "TestMailStackDevIdentity", {
      env: testEnv,
      stackProps: {
        environment: "dev",
        branch: "feature-x",
      },
    });

    const template = Template.fromStack(stack);
    const sesForwardStatement = findSesForwardStatement(template);

    expect(sesForwardStatement).toBeDefined();
    expect(JSON.stringify(sesForwardStatement?.Resource)).toContain(
      "identity/new.markgraefler-volleys.de",
    );
  });

  it("targets the prod SES identity in production", () => {
    const app = createTestApp();
    const stack = new MailStack(app, "TestMailStackProdIdentity", {
      env: testEnv,
      stackProps: {
        environment: "prod",
        branch: "",
      },
    });

    const template = Template.fromStack(stack);
    const sesForwardStatement = findSesForwardStatement(template);
    const serializedResource = JSON.stringify(sesForwardStatement?.Resource);

    expect(sesForwardStatement).toBeDefined();
    expect(serializedResource).toContain("identity/markgraefler-volleys.de");
    expect(serializedResource).not.toContain("identity/new.markgraefler-volleys.de");
  });

  it("filters EventBridge on the computed inbound bucket name", () => {
    const app = createTestApp();
    const stack = new MailStack(app, "TestMailStackBucketFilter", {
      env: testEnv,
      stackProps: {
        environment: "dev",
        branch: "feature-x",
      },
    });

    const template = Template.fromStack(stack);

    template.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: {
        detail: {
          bucket: {
            name: [computeMailInboundBucketName("dev")],
          },
        },
      },
    });
  });
});
