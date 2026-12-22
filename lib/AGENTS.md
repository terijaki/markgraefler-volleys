# Infrastructure & Backend Guidelines

This file provides instructions specific to the `lib/` directory, which contains AWS CDK stacks and the database layer.

## Structure

- `lib/*-stack.ts` — AWS CDK stack definitions (one file per stack):
  - `lib/webapp-stack.ts` — Unified TanStack Start webapp (Nitro Lambda, CloudFront, S3)
  - `lib/sams-stack.ts` — SAMS provider consumer (SQS processor, DynamoDB table)
  - `lib/social-media-stack.ts` — Instagram sync Lambda + DynamoDB
  - `lib/migrations-stack.ts` — Dedicated DynamoDB migrations ledger table
  - `lib/media-stack.ts` — S3 bucket + CloudFront distribution for SAMS logos
  - `lib/mail-infra-stack.ts` — Environment-scoped SES identity, inbound S3, receipt rules, mail DNS
  - `lib/mail-stack.ts` — Branch-scoped mail forwarding (EventBridge, Lambda, DLQ); private emails via SSM
  - `lib/dns-stack.ts` — Route53 hosted zones and DNS records
  - `lib/monitoring-stack.ts` — CloudWatch alarms and SNS topics (prod + shared-dev only)
  - `lib/budget-stack.ts` — AWS Billing and cost alerts (prod + shared-dev only)
- `lib/db/` — DynamoDB client, schemas, repositories, and types (SAMS + social)
- `bin/cdk.ts` — CDK app entry point that instantiates all stacks

## Key files to reference

- CDK entry: `bin/cdk.ts`
- Account-baseline stacks: `BudgetStack` and `MonitoringStack` deploy for **prod** and **shared dev** (`main` / empty sanitized branch) only — not on feature-branch deploys. See `shouldDeployAccountOpsStacks` in `utils/cdk-deploy.ts`.
- Active stacks: `lib/webapp-stack.ts`, `lib/sams-stack.ts`, `lib/social-media-stack.ts`, `lib/media-stack.ts`, `lib/mail-infra-stack.ts`, `lib/mail-stack.ts`, `lib/dns-stack.ts`, `lib/monitoring-stack.ts`, `lib/budget-stack.ts`
- DB client: `lib/db/client.ts` (DynamoDB DocumentClient)
- DB schemas: `lib/db/schemas.ts` (Zod schemas for SAMS entities)
- DB repositories: `lib/db/repositories.ts` (repository pattern for SAMS CRUD + queries)
- Club content: `app/src/content/` (git-managed; not DynamoDB)

## CDK conventions

- Use AWS SSO for authentication. Authenticate with your configured SSO session and export credentials for the appropriate profile before running CDK commands — see `docs/SETUP.md` for setup instructions.
- Dev CDK commands use the `mv-dev` profile; prod commands use the `mv-prod` profile.
- Before deploying, always run `bun run cdk:synth:all` and `bun run cdk:diff` to verify changes.
- Deploy a single stack: `bun run cdk:deploy {StackName}`
- Deploy all stacks: `bun run cdk:deploy:all`
- Scheduled tasks use EventBridge constructs — see existing stacks for patterns.

## Integration points / external services

- **AWS:** CDK stacks create Lambdas, DynamoDB tables, S3 buckets. Use the `mv-dev` profile for dev and `mv-prod` for prod.
- **SAMS data:** Provider consumer (`lib/sams-stack.ts`) — projections in DynamoDB; types from `sams-provider-events`. Live ticker uses `backend.sams-ticker.de` (separate service).
- **Mail:** Private destination emails live in SSM under `/mv/${environment}/member-emails/<slug>` (never in git).
- **Background/schedulers:** EventBridge rules are defined in CDK constructs.

## DB conventions

- DynamoDB access goes through the repository pattern in `lib/db/repositories.ts` (SAMS / social only).
- Schemas are defined in `lib/db/schemas.ts` — update schemas and repositories together.

## Server functions (replacing tRPC)

The webapp uses **TanStack React Start server functions** instead of tRPC. All data fetching is server-side rendered in `app/src/server/functions/`:

- Each server function is a `createServerFn()` with optional input validators (Zod).
- Results are used via React Query hooks under `app/src/hooks/dataQueries.ts`.
- Server-only logic (DynamoDB, AWS SDK, etc.) belongs in `*.server.ts` files — see `app/AGENTS.md` for the full file-layout convention.
- This approach eliminates the need for a separate tRPC API layer.

## Testing

- Stack unit tests live alongside stack files (e.g., `lib/sams-stack.test.ts`).
- Use `aws-sdk-client-mock` for AWS SDK calls in tests.
- Run tests: `bun run test`
