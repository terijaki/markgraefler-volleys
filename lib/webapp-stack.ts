/**
 * CDK Stack for the combined WebApp (TanStack Start / Nitro aws-lambda preset)
 *
 * Architecture:
 * - Lambda Function URL (streaming) ← Nitro server handler (.output/server/index.mjs)
 * - CloudFront distribution
 *   · Default behavior → Lambda Function URL (all requests: SSR + API routes)
 *   · /assets/* behavior → S3 static assets origin (immutable, long TTL)
 *   · /_build/* behavior → S3 static assets origin
 *   · /docs/* behavior → S3 static assets origin (downloadable documents)
 *   · /content-images/* behavior → S3 static assets (build-time content variants)
 * - S3 bucket for static assets (.output/public/)
 * - Route53 A record pointing to CloudFront
 */

import { execFileSync } from "node:child_process";
import * as cdk from "aws-cdk-lib";
import type * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as route53Targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import type { Construct } from "constructs";
import { Club } from "@project.config";
import { SOCIAL_TABLE_ENV_VAR, computeSamsDataTableName } from "./db/env";
import { buildWebappDomain, buildWebappUrl } from "@utils/webapp-url";
import { computeResourceBranchSuffix } from "@utils/cdk-naming";

export interface WebAppStackProps extends cdk.StackProps {
  stackProps?: {
    environment: string;
    branch: string;
  };
  socialTableName: string;
  mediaBucketName: string;
  /** CloudFront URL of the media stack — used for SAMS club logos */
  mediaCloudFrontUrl?: string;
  hostedZone?: route53.IHostedZone;
  /** CloudFront certificate (must be in us-east-1) */
  cloudFrontCertificate?: acm.ICertificate;
}

export class WebAppStack extends cdk.Stack {
  public readonly distribution: cloudfront.Distribution;
  public readonly webappLambda: lambda.Function;
  public readonly webappUrl: string;

  constructor(scope: Construct, id: string, props: WebAppStackProps) {
    super(scope, id, props);

    const environment = props.stackProps?.environment || "dev";
    const branch = props.stackProps?.branch || "";
    const branchSuffix = computeResourceBranchSuffix(environment, branch);
    const isProd = environment === "prod";
    const isCdkDestroy = process.env.CDK_DESTROY === "true";
    // prod: markgraefler-volleys.de  dev: dev.new.markgraefler-volleys.de  feature: dev-<branch>.new.markgraefler-volleys.de
    const webappDomain = buildWebappDomain(environment, branch);
    const webappUrl = buildWebappUrl(environment, branch);
    const wwwWebappDomain = `www.${webappDomain}`;
    const distributionDomainNames = isProd ? [webappDomain, wwwWebappDomain] : [webappDomain];

    // Build the webapp once upfront so .output/server and .output/public exist
    if (!isCdkDestroy) {
      execFileSync("bun", ["run", "build"], {
        cwd: process.cwd(),
        stdio: "inherit",
      });
    }

    // Compute ARNs for cross-stack table and bucket grants (no CF cross-stack reference)
    const stack = cdk.Stack.of(this);
    const samsTableName = computeSamsDataTableName(environment, branch);
    const samsTableArn = stack.formatArn({
      service: "dynamodb",
      resource: "table",
      resourceName: samsTableName,
    });
    const socialTableArn = stack.formatArn({
      service: "dynamodb",
      resource: "table",
      resourceName: props.socialTableName,
    });

    const lambdaEnvironment: Record<string, string> = {
      [SOCIAL_TABLE_ENV_VAR]: props.socialTableName,
      CDK_ENVIRONMENT: environment,
      APP_BASE_URL: webappUrl,
      MEDIA_BUCKET_NAME: props.mediaBucketName,
      SAMS_TABLE_NAME: samsTableName,
      ...(branch ? { BRANCH_NAME: branch } : {}),
      ...(props.mediaCloudFrontUrl ? { MEDIA_CLOUDFRONT_URL: props.mediaCloudFrontUrl } : {}),
      NODE_ENV: "production",
    };

    // ── S3 bucket for static assets (.output/public/) ───────────────────────
    const assetsBucket = new s3.Bucket(this, "WebAppAssetsBucket", {
      bucketName: `${Club.slug}-webapp-assets-${environment}${branchSuffix}`,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProd,
    });

    // ── Lambda Function (Nitro aws-lambda output) ────────────────────────────
    const logGroup = new cdk.aws_logs.LogGroup(this, "WebAppLogGroup", {
      logGroupName: `/mv/${environment}${branchSuffix}/webapp/webapp`,
      retention: cdk.aws_logs.RetentionDays.TWO_MONTHS,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // Nitro's aws-lambda preset outputs a single ESM handler file
    this.webappLambda = new lambda.Function(this, "WebAppLambda", {
      functionName: `mv-webapp-${environment}${branchSuffix}`,
      // During destroy the build output doesn't exist — use a stub so CDK can synthesize
      code: isCdkDestroy
        ? lambda.Code.fromInline("exports.handler = async () => {};")
        : lambda.Code.fromAsset("app/.output/server"),
      handler: "index.handler",
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.seconds(30),
      memorySize: 1024,
      logGroup,
      environment: lambdaEnvironment,
    });

    // Grant Lambda access to social and SAMS tables via computed ARNs
    dynamodb.Table.fromTableArn(this, "SocialTableRef", socialTableArn).grantReadData(
      this.webappLambda,
    );
    dynamodb.Table.fromTableArn(this, "SamsDataTableRef", samsTableArn).grantReadWriteData(
      this.webappLambda,
    );
    this.webappLambda.addToRolePolicy(
      new cdk.aws_iam.PolicyStatement({
        effect: cdk.aws_iam.Effect.ALLOW,
        actions: ["dynamodb:Query"],
        resources: [`${samsTableArn}/index/*`],
      }),
    );

    // Grant S3 read for SAMS logos in the media bucket
    s3.Bucket.fromBucketName(this, "MediaBucketRef", props.mediaBucketName).grantRead(
      this.webappLambda,
    );

    // Lambda Function URL (NONE auth — CloudFront handles access control).
    // RESPONSE_STREAM lets Nitro stream deferred SSR sections (<Await>) as they resolve.
    const fnUrl = this.webappLambda.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
    });

    // ── Cache policies ─────────────────────────────────────────────────────
    const staticAssetsCachePolicy = new cloudfront.CachePolicy(this, "StaticAssetsCachePolicy", {
      cachePolicyName: `mv-webapp-static-${environment}${branchSuffix}`,
      defaultTtl: cdk.Duration.days(365),
      minTtl: cdk.Duration.days(1),
      maxTtl: cdk.Duration.days(365),
      comment: "Long-lived cache for hashed static assets",
    });

    const ssrCachePolicy = new cloudfront.CachePolicy(this, "SsrCachePolicy", {
      cachePolicyName: `mv-webapp-ssr-${environment}${branchSuffix}`,
      defaultTtl: cdk.Duration.seconds(0),
      minTtl: cdk.Duration.seconds(0),
      maxTtl: cdk.Duration.days(1),
      comment: "SSR + API: cache duration driven by origin Cache-Control (see Nitro routeRules)",
      headerBehavior: cloudfront.CacheHeaderBehavior.none(),
      cookieBehavior: cloudfront.CacheCookieBehavior.none(),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.none(),
    });

    // ── CloudFront distribution ────────────────────────────────────────────
    const lambdaOrigin = new origins.FunctionUrlOrigin(fnUrl);
    const s3Origin = origins.S3BucketOrigin.withOriginAccessControl(assetsBucket);

    const staticBehavior: cloudfront.BehaviorOptions = {
      origin: s3Origin,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
      cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD_OPTIONS,
      cachePolicy: staticAssetsCachePolicy,
      compress: true,
    };

    this.distribution = new cloudfront.Distribution(this, "WebAppDistribution", {
      defaultBehavior: {
        origin: lambdaOrigin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: ssrCachePolicy,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
      },
      additionalBehaviors: {
        "/assets/*": staticBehavior,
        "/_build/*": staticBehavior,
        "/docs/*": staticBehavior,
        "/content-images/*": staticBehavior,
      },
      errorResponses: [
        {
          httpStatus: 404,
          ttl: cdk.Duration.minutes(10),
        },
        {
          httpStatus: 403,
          ttl: cdk.Duration.minutes(10),
        },
      ],
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      comment: isProd
        ? "Markgräfler Volleys WebApp (Prod)"
        : `Markgräfler Volleys WebApp (${environment}${branchSuffix})`,
      ...(props.cloudFrontCertificate && props.hostedZone
        ? {
            domainNames: distributionDomainNames,
            certificate: props.cloudFrontCertificate,
          }
        : {}),
    });

    // ── Static asset deployment ────────────────────────────────────────────
    if (!isCdkDestroy) {
      new s3deploy.BucketDeployment(this, "WebAppAssetsDeployment", {
        sources: [s3deploy.Source.asset("app/.output/public")],
        destinationBucket: assetsBucket,
        distribution: this.distribution,
        distributionPaths: ["/assets/*", "/_build/*", "/docs/*", "/content-images/*"],
        prune: true,
        memoryLimit: 512,
      });
    }

    // ── DNS record ─────────────────────────────────────────────────────────
    if (props.hostedZone && props.cloudFrontCertificate) {
      new route53.ARecord(this, "WebAppARecord", {
        zone: props.hostedZone,
        recordName: webappDomain,
        target: route53.RecordTarget.fromAlias(
          new route53Targets.CloudFrontTarget(this.distribution),
        ),
      });

      if (isProd) {
        new route53.ARecord(this, "WebAppWwwARecord", {
          zone: props.hostedZone,
          recordName: wwwWebappDomain,
          target: route53.RecordTarget.fromAlias(
            new route53Targets.CloudFrontTarget(this.distribution),
          ),
        });
      }

      this.webappUrl = webappUrl;
    } else {
      this.webappUrl = `https://${this.distribution.distributionDomainName}`;
    }

    // ── Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, "WebAppUrl", {
      value: this.webappUrl,
      description: "Markgräfler Volleys WebApp URL",
      exportName: `mv-webapp-url-${environment}${branchSuffix}`,
    });
  }
}
