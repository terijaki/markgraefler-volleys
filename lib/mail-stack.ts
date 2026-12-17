import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as actions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import * as snsSubscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";
import { Club } from "@/project.config";
import type { MailForwardLambdaEnvironment } from "@/lambda/mail/types";
import { MvNodejsFunction } from "./construct/mv-nodejs-function";
import { computeMailInboundBucketName, getMailEnvironmentConfig } from "./mail-env";
import { computeResourceBranchSuffix } from "@utils/cdk-naming";

interface MailStackProps extends cdk.StackProps {
  stackProps?: {
    environment: string;
    branch: string;
  };
  alertEmail?: string;
}

/**
 * Branch-scoped mail forwarding stack.
 *
 * Singleton resources (SES receipt rule set, inbound S3 bucket, SES identity)
 * are provisioned by MailInfraStack — see docs/EMAIL_PROXY_MAIL_INFRA.md.
 *
 * This stack deploys only the branch-scoped moving parts:
 *   - EventBridge rule filtering S3 Object Created events from the inbound bucket
 *   - Lambda for proxy lookup + MIME retrieval + SES forwarding
 *   - Dead-letter queue (DLQ) for failed forwarding attempts
 *   - CloudWatch alarm on DLQ depth
 *
 * Member alias → private email resolution uses git-managed content slugs plus
 * SSM parameters under `/mv/${environment}/member-emails/<slug>` (no DynamoDB).
 */
export class MailStack extends cdk.Stack {
  public readonly mailForwardLambda: lambda.IFunction;

  constructor(scope: Construct, id: string, props: MailStackProps) {
    super(scope, id, props);

    const environment = props.stackProps?.environment || "dev";
    const branch = props.stackProps?.branch || "";
    const branchSuffix = computeResourceBranchSuffix(environment, branch);
    const isProd = environment === "prod";

    const mailConfig = getMailEnvironmentConfig(environment);
    const inboundBucketName = computeMailInboundBucketName(environment);
    const memberEmailsSsmPrefix = `/mv/${environment}/member-emails/`;

    // Dead-letter queue — catches emails that could not be forwarded
    const dlq = new sqs.Queue(this, "MailForwardDlq", {
      queueName: `mail-forward-dlq-${environment}${branchSuffix}`,
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
    });

    // Reference the environment-scoped inbound S3 bucket (shared, not branch-scoped)
    const inboundBucket = s3.Bucket.fromBucketName(this, "InboundBucket", inboundBucketName);

    // Lambda for mail forwarding
    const mailForward = new MvNodejsFunction(this, "MailForward", {
      namespace: "mail",
      name: "mail-forward",
      entry: path.join(__dirname, "../lambda/mail/mail-forward.ts"),
      memorySize: 128,
      deadLetterQueue: dlq,
      retryAttempts: 2,
      environment: {
        CDK_ENVIRONMENT: environment,
        BRANCH_NAME: isProd ? "" : branch,
        MEMBER_EMAILS_SSM_PREFIX: memberEmailsSsmPrefix,
        FORWARD_FROM_EMAIL: mailConfig.systemFromEmail,
        RECIPIENT_DOMAIN: mailConfig.recipientDomain,
      } satisfies MailForwardLambdaEnvironment,
    }).lambdaFunction;

    // Grant S3 read access for retrieving raw MIME email objects
    inboundBucket.grantRead(mailForward);

    // Grant SSM read for private member emails. GetParametersByPath is
    // authorized against the requested path, not each returned child, so
    // allow both the path itself and every parameter under it.
    const memberEmailsPath = `mv/${environment}/member-emails`;
    const memberEmailsPathArn = cdk.Stack.of(this).formatArn({
      service: "ssm",
      resource: "parameter",
      resourceName: memberEmailsPath,
      arnFormat: cdk.ArnFormat.SLASH_RESOURCE_NAME,
    });
    const memberEmailsChildrenArn = cdk.Stack.of(this).formatArn({
      service: "ssm",
      resource: "parameter",
      resourceName: `${memberEmailsPath}/*`,
      arnFormat: cdk.ArnFormat.SLASH_RESOURCE_NAME,
    });
    mailForward.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParametersByPath", "ssm:GetParameter"],
        resources: [memberEmailsPathArn, memberEmailsChildrenArn],
      }),
    );

    // SecureString parameters decrypt through SSM; scope kms:Decrypt to that hop.
    mailForward.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["kms:Decrypt"],
        resources: [`arn:aws:kms:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:key/*`],
        conditions: {
          StringEquals: {
            "kms:ViaService": `ssm.${cdk.Stack.of(this).region}.amazonaws.com`,
          },
        },
      }),
    );

    // Grant SES send-email permission for forwarding
    mailForward.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ses:SendEmail", "ses:SendRawEmail"],
        resources: [
          `arn:aws:ses:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:identity/${isProd ? Club.domain : `new.${Club.domain}`}`,
        ],
      }),
    );

    // EventBridge rule: S3 Object Created in inbound bucket → Lambda
    // Uses the source S3 bucket ARN to filter only inbound emails.
    // Branch-scoped rule name ensures concurrent branches don't share the rule.
    const rule = new events.Rule(this, "InboundMailRule", {
      ruleName: `mail-inbound-${environment}${branchSuffix}`,
      description: `Route inbound SES emails from S3 to mail-forward Lambda (${environment}${branchSuffix})`,
      eventPattern: {
        source: ["aws.s3"],
        detailType: ["Object Created"],
        detail: {
          bucket: {
            name: [inboundBucketName],
          },
        },
      },
    });

    rule.addTarget(
      new targets.LambdaFunction(mailForward, {
        deadLetterQueue: dlq,
        retryAttempts: 2,
      }),
    );

    // CloudWatch alarm: DLQ message count > 0 → alert
    const dlqAlarm = new cloudwatch.Alarm(this, "MailForwardDlqAlarm", {
      alarmName: `mail-forward-dlq-${environment}${branchSuffix}`,
      alarmDescription: "Mail forwarding Lambda has failed processing — check DLQ",
      metric: dlq.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(5),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    if (props.alertEmail) {
      const alarmTopic = new sns.Topic(this, "MailForwardAlarmTopic", {
        topicName: `mail-forward-alarm-${environment}${branchSuffix}`,
      });
      alarmTopic.addSubscription(new snsSubscriptions.EmailSubscription(props.alertEmail));
      dlqAlarm.addAlarmAction(new actions.SnsAction(alarmTopic));
    }

    this.mailForwardLambda = mailForward;
  }
}
