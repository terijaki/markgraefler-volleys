# Project Guidelines

This file provides instructions for AI coding agents working in this repository.
Subfolder-level `AGENTS.md` files contain additional context for specific areas of the codebase.

## Quick Overview

- **Unified monorepo** with bun workspaces: `app` (single TanStack Start app + Nitro backend).
- **Frontend & SSR:** TanStack Start with file-based routes, Mantine UI components — see [`app/AGENTS.md`](app/AGENTS.md).
- **Server functions:** Nitro-backed server functions under `app/src/server/functions/` — use the `*.ts` / `*.server.ts` split documented in [`app/AGENTS.md`](app/AGENTS.md).
- **Backend/Infra:** AWS CDK (in `lib/`, `bin/cdk.ts`) producing WebApp Lambda, API Gateway, DynamoDB, S3 — see [`lib/AGENTS.md`](lib/AGENTS.md).
- **Background Lambdas:** Sync tasks, ICS/Sitemap/Social handlers under `lambda/` — see [`lambda/AGENTS.md`](lambda/AGENTS.md).
- **Shared runtime code:** `lib/db/` (repository layer), `lib/*-stack.ts` (CDK stacks), `lib/db/schemas.ts` (DB schemas).

## Commands you will use often

- **Install deps:** `vp install` at repo root.
- **Run webapp locally:**
  - `vp dev` — start unified webapp dev server (includes website public routes + admin auth).
- **Build:** `vp build`.
- **Lint / format / typecheck:**
  - `vp check` / `vp check --fix` (lint + format + typecheck)
  - `vpr verify` (combined check + tests)
- **Tests:** `vp test` (or `vp test <path/to/test>` for a single file).
- **DB / scripts:** `vpr db:seed`, `vpr db:seed:sams`
- **CDK:** `vpr cdk:synth`, `vpr cdk:deploy`, `vpr cdk:deploy:all` (dev scripts use AWS profile `mv-dev`; prod scripts use `mv-prod`). Authenticate via AWS SSO before running CDK commands — see `docs/SETUP.md` for setup instructions.
- **WebApp build prep:** `vp build` (outputs `.output/` with Nitro server + static assets).

## Global codebase conventions

- **Formatting & linting:** Use Vite+ (Oxlint + Oxfmt). Run `vp check` to validate, `vp check --fix` to auto-fix.
- **Strings & style:** double quotes, semicolons, 2-space indentation.
- **Auth docs:** better-auth LLM documentation is available at https://better-auth.com/llms.txt.
- **Types:** prefer `import type` where applicable; keep `tsconfig.json` settings in mind when adding exports.
  - **CRITICAL:** Never cast as `unknown` or `any` — instead, find proper type-safe patterns using TypeScript's type system. For Zod schemas, use `z.infer<>` to derive proper types, use object spreading with conditional properties, or build updates incrementally with proper intermediate types.
- **Dates:** use `dayjs` (project-wide convention — do not introduce other date libraries).
- **Iteration patterns:** prefer `for...of` over `.forEach` in shared code.
- **Avoid adding new dependencies** without strong justification — prefer reusing packages listed in `package.json` catalog.
- **Environment variables:** use Varlock (https://varlock.dev/llms.txt.) for secure management of secrets and environment variables. Avoid hardcoding sensitive values or using `.env` files.

## What NOT to change / be cautious about

- Don't change project-wide Vite+, bun workspace, or CDK bootstrapping without coordinating — these affect CI and deployments.
- Avoid introducing new runtime dependencies lightly; prefer reusing packages listed in `package.json` catalog.

## When creating code suggestions

- Keep edits minimal and focused: follow existing file patterns (imports, export shapes, naming).
- Prefer small, reviewable PRs that change one area (frontend, lambda, or infra) at a time.
- When updating infra (`lib/*.ts`), include `cdk synth` output notes and required context (e.g., environment variables, AWS profile).

## PR merge gate

Order:

1. Implement; CI green.
2. Comment `bugbot run` once when the PR is truly ready (Bugbot runs only when mentioned; never on an already-reviewed commit; rerun only after a substantial fix).
3. Collect all Bugbot and CI findings and fix them in one batch.
4. Independent review of the final commit by a fresh, separate agent on the Auto model that did not write the code. It posts a short report in the PR, with no personal names and no mention of who reviewed or wrote it, covering: what the PR does (including what the diff doesn't spell out); the safety fact (the one fact it is safe because of, marked proven by a test or script, or unproven); blast radius; damage if wrong and who would notice; complexity (small/medium/large, should it have been split); door type (two-way = revert/redeploy undoes it; one-way = data migration or deletion, schema change, breaking API change, messages to users, production permissions); testing needed; whether all Bugbot findings were handled; verdict (approve or changes needed) plus risk tier. Changes needed → fix in one batch and rerun the review on the new final commit.
5. Merge or hand over by tier.

Risk tiers:

- **Low** — two-way door with small blast radius: the Engineering agent may merge once CI is green, the review approves, and needed testing is done.
- **High** — one-way door, large blast radius, or high complexity: hand to the owner, who merges.
- **Critical path** — any change to auth and sign-in, payments and billing, permissions and roles, personal data, or secrets: an agent never merges it; the owner always merges; such PRs get the `critical-path` label. If Engineering and reviewer disagree on the tier, the higher one wins.

Critical-path paths in this repo (keep identical to `.cursor/rules/pr-merge-gate.mdc` and `.github/workflows/critical-path-label.yml`):

- `app/src/auth/**` — better-auth server config, OTP, session storage, member/auth adapter
- `app/src/routes/api/auth/**` — auth HTTP API handlers
- `app/src/routes/admin/**` — admin UI, login, and OTP sign-in
- `app/src/components/admin/**` — admin login UI
- `app/src/lib/auth-*` — auth client and route guards
- `app/src/lib/root-session*` — root session loading
- `app/src/middleware.ts` — session, auth, and Admin-role middleware
- `app/src/server/functions/session*` — session server functions
- `app/src/server/functions/members*` — member CRUD (private email, phone, auth roles)
- `app/src/server/functions/member-alias*` — proxy-email alias handling
- `app/src/server/queries*` — member lookups by private/proxy email (OTP routing, admin lookup)
- `lib/db/entities/content/member.ts` — member entity including PII and `authRole`
- `lib/db/repositories/members*` — member repository / email index keys usage
- `lib/db/repositories/member-email-keys.ts` — private/proxy email GSI keys
- `lib/db/schemas.ts` — Zod schemas including member PII and roles
- `lambda/mail/**` — inbound mail forwarder (resolves personal proxy emails)
- `lib/mail-*.ts` — mail stacks and env (personal email delivery infra)
- `.env.schema` — Varlock env schema and SSM/secret parameter bindings
- `env.d.ts` — generated types for env/secrets schema
- `lib/webapp-stack*` — injects `BETTER_AUTH_SECRET` and webapp IAM policies
- `lib/content-db-stack*` — DynamoDB for members and auth storage indexes
- `.github/workflows/cdk-deploy.yml` — deploy workflow (OIDC, Varlock secrets)
- `.github/workflows/cdk-destroy.yml` — destroy workflow (OIDC, Varlock secrets)
- `.github/workflows/critical-path-label.yml` — critical-path labelling workflow (self-covering so changes to it are labelled)

## Agent skills

Agent workflows live in `.agents/skills/`. Invoke them when the user names a skill or the task matches a skill description.

### Issue tracker

Issues are tracked in GitHub Issues, and external pull requests are also treated as a triage request surface. See [`docs/agents/issue-tracker.md`](docs/agents/issue-tracker.md).

### Domain docs

Domain docs are configured as single-context (root `CONTEXT.md` plus root `docs/adr/`). See [`docs/agents/domain.md`](docs/agents/domain.md).
