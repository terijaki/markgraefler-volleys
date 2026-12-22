# markgraefler-volleys.de

Source code for the [Markgräfler Volleys](https://markgraefler-volleys.de) website and infrastructure.

## Prerequisites

- [Bun](https://bun.com/) `1.5.0` — package manager and native lint/fmt/check tooling (pinned in `.bun-version`)
- [Node.js 26+](https://nodejs.org/) — required by AWS CDK and some tooling
- [AWS CLI v2](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) — for AWS access
- [AWS CDK](https://docs.aws.amazon.com/cdk/v2/guide/getting-started.html) — for infrastructure deployments

## Getting started

```sh
bun install
```

Create a `.env.local` file at the repo root with the following environment variables (ask a maintainer for the values):

```sh
# CDK
CDK_ENVIRONMENT="dev"
CDK_BUDGET_ALERT_EMAIL="you@example.com"
CDK_MONITORING_ALERT_EMAIL="you@example.com"

# Sentry (build-time source maps; runtime environment uses CDK_ENVIRONMENT on Lambda)
SENTRY_AUTH_TOKEN=""
```

## AWS Authentication

This project uses **AWS SSO** with two accounts:

| Profile         | Account        | Purpose     |
| --------------- | -------------- | ----------- |
| `mvolleys-dev`  | `926634327887` | Development |
| `mvolleys-prod` | `883425316554` | Production  |

### Initial setup

Configure your AWS SSO session once in `~/.aws/config`:

```ini
[sso-session <your-session-name>]
sso_start_url = https://<your-sso-start-url>
sso_region = eu-central-1
sso_registration_scopes = sso:account:access

[profile mvolleys-dev]
sso_session = <your-session-name>
sso_account_id = 926634327887
sso_role_name = DeveloperAdministratorAccess
region = eu-central-1

[profile mvolleys-prod]
sso_session = <your-session-name>
sso_account_id = 883425316554
sso_role_name = DeveloperAdministratorAccess
region = eu-central-1
```

### Authenticating before development

Once per day (when credentials expire), log in and export credentials into your shell:

```sh
# 1. Refresh the SSO session (opens browser)
aws sso login --sso-session <your-session-name>

# 2. Export credentials for the dev account into your shell
eval "$(aws configure export-credentials --profile mv-dev --format env)"
export AWS_PROFILE=mv-dev
export AWS_REGION=eu-central-1
```

After this, all `bun run cdk:*` and `bun run db:seed:sams` commands will use your dev account automatically.

For prod operations, replace `mv-dev` with `mv-prod` in step 2.

## Common commands

```sh
bun run dev         # Start local dev server
bun lint            # Lint
bun fmt --check     # Format check
bun check           # Typecheck
bun run test        # Unit/integration tests (bun:test, --isolate)
bun run test:e2e    # Playwright E2E (requires a running app URL)
bun run verify      # Lint + format check + typecheck + tests

bun run db:seed:sams # Trigger SAMS sync Lambdas (dev fixtures)

bun run cdk:synth:all # Synthesize CDK stacks (dev)
bun run cdk:diff      # Show changes vs deployed (dev)
bun run cdk:deploy:all # Deploy all stacks (dev)
bun run cdk:deploy:prod # Deploy all stacks (prod, requires mv-prod credentials)
```

## Club content and images

Public club data (teams, members, sponsors, locations) lives in typed TypeScript modules under `app/src/content/`. Source images are committed under `app/content-assets/` and processed at build time via `Bun.Image` (`scripts/build-images.ts`, wired through the Vite plugin) into `app/public/content-images/` (gitignored).

Do **not** put private member emails in git.

## Member private emails (SSM)

Mail forwarding resolves proxy aliases to private destinations via SSM Parameter Store. Create one SecureString parameter per member slug:

| Field    | Value                                         |
| -------- | --------------------------------------------- |
| Name     | `/mv/<env>/member-emails/<slug>`              |
| Type     | `SecureString`                                |
| DataType | `email`                                       |
| Value    | private destination address (never committed) |

Examples: `/mv/dev/member-emails/member.one`, `/mv/prod/member-emails/member.one`.

The mail-forward Lambda reads the path with `GetParametersByPath` (cached in memory) and never logs parameter values.

## GitHub Actions / CI

### How deployments work

| Branch    | AWS account | Role ARN                                              |
| --------- | ----------- | ----------------------------------------------------- |
| `main`    | prod        | `arn:aws:iam::883425316554:role/GitHubActionsCDKRole` |
| any other | dev         | `arn:aws:iam::926634327887:role/GitHubActionsCDKRole` |

Feature-branch deploys create branch-scoped app stacks only. **Budget** and **Monitoring** stacks are account-baseline resources and deploy for prod and shared dev (`main`) — not per feature branch.

Deployments use OIDC — no long-lived access keys. Each AWS account needs an IAM role named `GitHubActionsCDKRole` that GitHub Actions can assume.

Required IAM setup in each account:

- Create the GitHub OIDC provider for `token.actions.githubusercontent.com` if it does not already exist.
- Create the IAM role `GitHubActionsCDKRole` in that account.
- Attach a trust policy that allows `sts:AssumeRoleWithWebIdentity` from the GitHub OIDC provider.
- Restrict the trust policy to this repository with `token.actions.githubusercontent.com:sub = repo:terijaki/markgraefler-volleys:*`.
- Allow `token.actions.githubusercontent.com:aud = sts.amazonaws.com`.
- Grant the role the AWS permissions needed for CDK deploys, destroys, and any supporting reads or writes.

Current working policy set on `GitHubActionsCDKRole`:

- CDK deploy permissions (CloudFormation, Lambda, DynamoDB, S3, etc.)
- `sqs:SendMessage` / `sqs:GetQueueUrl` on branch-scoped `sams-provider-events-*` queues (for `db:seed:sams` in CI)

- `AWSCloudFormationFullAccess`
- `IAMFullAccess`
- `AWSLambda_FullAccess`
- `AmazonAPIGatewayAdministrator`
- `AmazonDynamoDBFullAccess`
- `AmazonEventBridgeFullAccess`
- `AmazonS3FullAccess`
- `CloudFrontFullAccess`
- `AmazonSSMReadOnlyAccess`

The trust policy shape is documented in:

- `github-actions-trust-policy.json` — prod account
- `github-actions-trust-policy-dev.json` — dev account

### Workflow configuration

The workflow files reference the IAM role ARNs directly. The role ARN is configuration, not a secret; the trust policy and IAM permissions are what secure the OIDC flow.

The role name is intentionally stable across accounts: `GitHubActionsCDKRole`. Only the account ID changes between prod and dev.

Application and deployment environment values such as `CDK_BUDGET_ALERT_EMAIL` are **not** stored as GitHub repository secrets. GitHub Actions assumes the appropriate AWS role via OIDC, then Varlock loads those values from AWS SSM Parameter Store / AWS Secrets Manager as defined by the environment schema.
