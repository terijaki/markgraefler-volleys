# Lambda Guidelines

This file provides instructions specific to the `lambda/` directory, which contains the AWS Lambda function implementations.

## Structure

- `lambda/sams/` — SAMS provider consumer processor (`sams-provider-events.ts`) and shared SAMS types
- `lambda/mail/` — SES inbound mail forwarding (git content + SSM private emails)
- `lambda/social/` — Lambdas for social media integrations (Instagram feed sync to `mv-social-*` DynamoDB)
- `lambda/utils/` — Shared Lambda utilities (console logger facade, Sentry error reporting)

## Key files to reference

- `lambda/sams/sams-provider-events.ts` — SQS processor for provider projections
- `lambda/mail/mail-forward.ts` — inbound mail forwarder
- `lambda/social/behold-sync.ts` — social media Lambda example

## Lambda conventions

- Each Lambda file exports a single handler function.
- Unit tests live alongside the Lambda file (e.g., `sams-provider-events.test.ts` next to `sams-provider-events.ts`).
- Use `aws-sdk-client-mock` in tests wherever AWS SDK calls are present.
- Use `createLambdaResources()` (`lambda/utils/resources.ts`) for structured console logging and the Sentry utility (`lambda/utils/sentry.ts`) for error reporting. Worker handlers export `Sentry.wrapHandler(fn, { captureTimeoutWarning: true })`.

## Testing

- Run all Lambda tests: `bun run test`
- Run a single test file: `bun test --isolate=modules lambda/sams/sams-provider-events.test.ts`
- Mock AWS SDK calls with `aws-sdk-client-mock` (see existing tests for patterns).
- Mail-forward tests must use synthetic member names/emails only — never real private emails.

## CDK wiring

Lambda functions are declared and wired up in the CDK stacks under `lib/` (e.g., `lib/sams-stack.ts`, `lib/social-media-stack.ts`, `lib/mail-stack.ts`). When adding a new Lambda, update the corresponding CDK stack as well.
