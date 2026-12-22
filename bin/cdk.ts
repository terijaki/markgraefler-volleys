import "varlock/auto-load";
import { ENV } from "varlock/env";
import { resolveDlqAlertEmail, shouldDeployAccountOpsStacks } from "@utils/cdk-deploy";
import { getSanitizedBranch } from "@utils/deploy-branch";
import { getCdkNaming } from "@utils/cdk-naming";
import * as cdk from "aws-cdk-lib";
import { DNS } from "@/project.config";
import { BudgetStack } from "../lib/budget-stack";
import { DnsStack } from "../lib/dns-stack";
import { MailInfraStack } from "../lib/mail-infra-stack";
import { MailStack } from "../lib/mail-stack";
import { MediaStack } from "../lib/media-stack";
import { MigrationsStack } from "../lib/migrations-stack";
import { MonitoringStack } from "../lib/monitoring-stack";
import { SamsStack } from "../lib/sams-stack";
import { SocialMediaStack } from "../lib/social-media-stack";
import { WebAppStack } from "../lib/webapp-stack";

const app = new cdk.App();

const environment = ENV.CDK_ENVIRONMENT || "dev";
const isProd = environment === "prod";
const deployMailInfra = process.env.CDK_DEPLOY_MAIL_INFRA === "true";

const branch = getSanitizedBranch();
const deployAccountOpsStacks = shouldDeployAccountOpsStacks({ isProd, branch });

const commonStackProps = {
  env: {
    region: process.env.CDK_REGION || "eu-central-1",
  },
  tags: {
    Environment: environment,
    ManagedBy: "AWS CDK",
    Branch: branch || "main",
  },
  stackProps: {
    environment,
    branch,
  },
};

if (deployMailInfra) {
  const mailInfraStackName = isProd ? "MailInfraStack-Prod" : "MailInfraStack-Dev";
  new MailInfraStack(app, mailInfraStackName, {
    ...commonStackProps,
    description: `Mail Infrastructure (SES, DNS, Inbound S3) (${environment})`,
    hostedZoneId: isProd ? DNS.prod.hostedZoneId : DNS.dev.hostedZoneId,
    hostedZoneName: isProd ? DNS.prod.hostedZoneName : DNS.dev.hostedZoneName,
  });
} else {
  // Environment-specific configuration
  const { stackName, envLabel } = getCdkNaming(isProd, branch);

  const mediaStackName = stackName("MediaStack");
  const webappStackName = stackName("WebAppStack");
  const samsStackName = stackName("SamsStack");
  const socialMediaStackName = stackName("SocialMediaStack");
  const migrationsStackName = stackName("MigrationsStack");
  const dnsStackName = stackName("DnsStack");
  const budgetStackName = stackName("BudgetStack");
  const monitoringStackName = stackName("MonitoringStack");
  const mailStackName = stackName("MailStack");

  const dnsStack = new DnsStack(app, dnsStackName, {
    ...commonStackProps,
    description: `DNS & Route53 (${envLabel})`,
    hostedZoneId: isProd ? DNS.prod.hostedZoneId : DNS.dev.hostedZoneId,
    hostedZoneName: isProd ? DNS.prod.hostedZoneName : DNS.dev.hostedZoneName,
    regionalCertificateArn: isProd ? DNS.prod.certificateArn : DNS.dev.certificateArn,
    cloudFrontCertificateArn: isProd
      ? DNS.prod.cloudFrontCertificateArn
      : DNS.dev.cloudFrontCertificateArn,
    devSubdomainDelegation: isProd
      ? {
          recordName: "new",
          nameservers: DNS.dev.delegationNameservers,
        }
      : undefined,
  });

  const mediaStack = new MediaStack(app, mediaStackName, {
    ...commonStackProps,
    description: `Media Storage (S3) (${envLabel})`,
    hostedZone: dnsStack.hostedZone,
    cloudFrontCertificate: dnsStack.cloudFrontCertificate,
  });

  // Budget monitoring - requires email for alerts
  const budgetEmail = ENV.CDK_BUDGET_ALERT_EMAIL;
  const monitoringEmail = ENV.CDK_MONITORING_ALERT_EMAIL || budgetEmail;
  // Feature branches keep CloudWatch DLQ alarms but skip SNS email subscriptions
  // (each new topic would require a fresh confirmation email).
  const dlqAlertEmail = resolveDlqAlertEmail({
    deployAccountOpsStacks,
    alertEmail: monitoringEmail,
  });

  new SamsStack(app, samsStackName, {
    ...commonStackProps,
    description: `SAMS provider consumer (${envLabel})`,
    mediaBucketName: mediaStack.bucketName,
    mediaCloudFrontUrl: mediaStack.cloudFrontUrl,
    alertEmail: dlqAlertEmail,
  });

  // Social Media Stack with Behold sync
  const socialMediaStack = new SocialMediaStack(app, socialMediaStackName, {
    ...commonStackProps,
    description: `Social Media API Services (${envLabel})`,
  });

  new MigrationsStack(app, migrationsStackName, {
    ...commonStackProps,
    description: `DynamoDB migrations ledger (${envLabel})`,
  });

  const webappStack = new WebAppStack(app, webappStackName, {
    ...commonStackProps,
    description: `MV WebApp (${envLabel})`,
    socialTableName: socialMediaStack.socialTableName,
    mediaBucketName: mediaStack.bucketName,
    mediaCloudFrontUrl: mediaStack.cloudFrontUrl,
    hostedZone: dnsStack.hostedZone,
    cloudFrontCertificate: dnsStack.cloudFrontCertificate,
  });

  // Mail forwarding stack — branch-scoped Lambda/EventBridge/DLQ/alarms
  new MailStack(app, mailStackName, {
    ...commonStackProps,
    description: `Inbound Mail Forwarding (${envLabel})`,
    alertEmail: dlqAlertEmail,
  });
  if (deployAccountOpsStacks) {
    if (budgetEmail) {
      new BudgetStack(app, budgetStackName, {
        ...commonStackProps,
        description: `Cost Budget & Alerts (${envLabel})`,
        alertEmail: budgetEmail,
      });
    } else {
      const message = "❌ CDK_BUDGET_ALERT_EMAIL not set";
      if (isProd) {
        console.error(`🚨  ${message} - production deployment requires budget alerts.`);
        process.exit(1);
      } else {
        console.warn(`⚠️  ${message} - skipping budget stack.`);
        console.warn("    Set CDK_BUDGET_ALERT_EMAIL in .env to enable cost alerts.");
      }
    }
  } else {
    console.warn(
      `⚠️  Skipping budget stack on feature branch "${branch}" — account-baseline stack, deploy from main or prod only.`,
    );
  }

  // Monitoring stack - setup alerts and dashboards
  if (deployAccountOpsStacks) {
    if (monitoringEmail) {
      new MonitoringStack(app, monitoringStackName, {
        ...commonStackProps,
        description: `Monitoring & Alerting (${envLabel})`,
        alertEmail: monitoringEmail,
        webappLambda: webappStack.webappLambda,
        mediaBucket: mediaStack.bucket,
        mediaDistribution: mediaStack.distribution,
        websiteDistribution: webappStack.distribution,
      });
    } else {
      const message = "❌ CDK_MONITORING_ALERT_EMAIL not set";
      if (isProd) {
        console.error(`🚨  ${message} - production deployment requires monitoring alerts.`);
        process.exit(1);
      } else {
        console.warn(`⚠️  ${message} - skipping monitoring stack.`);
        console.warn("    Set CDK_MONITORING_ALERT_EMAIL in .env to enable monitoring and alerts.");
      }
    }
  } else {
    console.warn(
      `⚠️  Skipping monitoring stack on feature branch "${branch}" — account-baseline stack, deploy from main or prod only.`,
    );
  }
}
