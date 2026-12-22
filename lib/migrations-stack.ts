import * as cdk from "aws-cdk-lib";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";
import { computeMigrationsTableName } from "./db/env";
import { computeResourceBranchSuffix } from "@utils/cdk-naming";

interface MigrationsStackProps extends cdk.StackProps {
  stackProps?: {
    environment: string;
    branch: string;
  };
}

/**
 * Dedicated DynamoDB ledger for migration runner locking / apply-once semantics.
 * Partition key: `migrationId` (matches `migrations/<YYYY-MM-DD>-<slug>.ts` ids).
 */
export class MigrationsStack extends cdk.Stack {
  public readonly migrationsTable: dynamodb.Table;
  public readonly migrationsTableName: string;

  constructor(scope: Construct, id: string, props?: MigrationsStackProps) {
    super(scope, id, props);

    const environment = props?.stackProps?.environment || "dev";
    const isProd = environment === "prod";
    const branch = props?.stackProps?.branch || "";
    const branchSuffix = computeResourceBranchSuffix(environment, branch);

    this.migrationsTableName = computeMigrationsTableName(environment, branch);

    this.migrationsTable = new dynamodb.Table(this, "MigrationsTable", {
      tableName: this.migrationsTableName,
      partitionKey: { name: "migrationId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      deletionProtection: isProd,
      pointInTimeRecoverySpecification: isProd ? { pointInTimeRecoveryEnabled: true } : undefined,
    });

    new cdk.CfnOutput(this, "MigrationsTableName", {
      value: this.migrationsTableName,
      description: "DynamoDB migrations ledger table name",
      exportName: `MigrationsTableName-${environment}${branchSuffix}`,
    });
  }
}
