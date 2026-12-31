# MoneyPilot

A household bill-planning app for couples and families. It also targets India, with INR households and UPI and Indian bank statement formats.

MoneyPilot shows a household what is coming before the next payday, how much is safe to spend, who owns each bill, and what needs a decision this week. Two partners share one household: each sees the same plan, confirms bills, and approves changes.

**MoneyPilot never moves money.** There are no pay, transfer or send-money actions. Bills are marked as paid, and changes go to the other partner for approval.

## What it does

- **Overview:** the cash runway to the next payday, safe-to-spend, and an early warning when a shortfall is coming.
- **Calendar:** bills, income and paydays on one household calendar.
- **Bills and renewals:** recurring bills and subscriptions, each with an owner (partner A, partner B or both), plus price-change and renewal flags.
- **Goals, proposals and tasks:** shared savings goals, what-if proposals, and a weekly list of decisions.
- **CSV import:** upload a bank statement. `packages/detection` finds the recurring payments, and every finding waits in a review queue until a person confirms, edits or ignores it. Nothing applies by itself. CSV statements are the only way data comes in besides typing it by hand.
- **Reminders:** email reminders before bills are due.

Sample statements are in [`design/fixtures/csv`](design/fixtures/csv), described in [`design/fixtures/csv/README.md`](design/fixtures/csv/README.md).

### Rules calculate every number

Every number on screen comes from a deterministic planning engine ([`packages/engine`](packages/engine)), checked against a golden sample household ([`design/fixtures/rivera-household.json`](design/fixtures/rivera-household.json)). Categories come from written rules in `packages/detection`. No text is produced for the user by anything but fixed templates. The hard rules for the code are in [`docs/HARD_RULES.md`](docs/HARD_RULES.md).

## Status

Early development; not open to users. The project runs on synthetic households only: the golden Rivera household and a generated Sharma household. There are no real users and no real user data.

Built so far: the planning engine, database, API, CSV import with a review queue, reminders, most web screens, and a billing adapter with a test provider only. Email capture was removed (see ADR-023 in [`docs/architecture/DECISIONS.md`](docs/architecture/DECISIONS.md)).

Still to do:

- **Web flows:** adding and editing bills, income and renewals by hand; approving or rejecting a partner’s change; the notifications list; reminder settings; the billing screen.
- **Privacy operations:** data export, household and account deletion, sharing settings, the activity log, and retention. The Members & privacy screen shows these, but the API behind them is not built, so they work only in mock mode.
- **Production hardening:** a database-backed store for repeated requests, daily rate caps, tracing and error reporting, and an end-to-end test against the real stack.
- **Deployment:** nothing is deployed. There are no container images and no deploy pipeline, and no real billing provider is chosen.

Planned later: realtime updates, a React Native mobile app, and bank connections through Plaid.

## Tech stack

| Area | Choice |
|---|---|
| Language | TypeScript everywhere (strict, ESM, Node 22) |
| Monorepo | pnpm workspaces + Turborepo |
| Web | Next.js (App Router) |
| API | Fastify, Zod contracts, generated OpenAPI client |
| Jobs | pg-boss worker with cron |
| Database | PostgreSQL with forced row-level security per household, Drizzle, SQL migrations |
| Auth, storage | Supabase Auth and Storage, reached only through our API |
| Notification email | Amazon SES (reminders, invites, sign-in codes) |
| Testing | Vitest, Testcontainers, Playwright, visual and accessibility checks |

## Repository layout

```
apps/web               Next.js web app (UI only, calls the API)
apps/api               Fastify HTTP server: routes, auth, webhooks
apps/worker            Background jobs and cron
packages/engine        Pure planning math (no I/O), golden and property tests
packages/db            Schema, migrations, RLS policies, seed data
packages/contracts     Zod schemas, OpenAPI and the typed client
packages/ui            Web components built on the design tokens
packages/format        Money and date formatting
packages/detection     CSV parsing, column mapping, categories and recurring-payment detection
packages/review-rules  Turns a confirmed finding into an item change
packages/notify        Email and push rendering and delivery
packages/billing       Billing adapter and entitlements
packages/crypto        Envelope encryption for bank-connection tokens
packages/observability Logging and tracing with PII redaction
design/                Design tokens and the golden fixture
docs/                  Specs, architecture, decisions and runbooks
```

## Getting started

**Prerequisites:** Node 22.13 or newer, pnpm 9 (`corepack enable pnpm`), and Docker Desktop.

### Mock mode (no database)

```bash
pnpm install
pnpm dev            # web on http://localhost:3100 with mocked data and a fake session
```

### Live mode, fully local

```bash
docker compose up -d postgres minio     # local Postgres and S3-compatible storage
cp .env.example .env.local              # defaults point at the local services
pnpm db:migrate && pnpm storage:init
pnpm dev:live                           # api :4000, worker, web :3100
```

To run against a real Supabase project, follow [`docs/runbooks/supabase-setup.md`](docs/runbooks/supabase-setup.md).

### Common commands

```bash
pnpm lint && pnpm typecheck
pnpm test             # unit, integration and architecture checks
pnpm test:engine      # planning engine golden and property tests
pnpm test:rls         # cross-household isolation tests
pnpm e2e              # Playwright end-to-end tests
pnpm contracts:gen    # regenerate the OpenAPI spec and typed client
```

## Security and privacy

- Every household-owned table uses forced row-level security, and CI runs cross-household isolation tests.
- Money is stored as integer cents; bill dates are household-local calendar dates.
- Full account numbers and plaintext tokens are never stored. Tokens are envelope-encrypted, and only the worker can decrypt them.
- Logs go through a shared logger that redacts personal data and amounts.

## Documentation

| Document | Covers |
|---|---|
| [`docs/DESIGN_SPEC.md`](docs/DESIGN_SPEC.md) | Screens, components, calculation rules, content and accessibility |
| [`docs/BACKEND_PLAN.md`](docs/BACKEND_PLAN.md) | Schema, API, jobs, CSV import and security |
| [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) | System context, containers, flows and module boundaries |
| [`docs/architecture/DECISIONS.md`](docs/architecture/DECISIONS.md) | Architecture decision records |
| [`docs/HARD_RULES.md`](docs/HARD_RULES.md) | Hard rules for the code |
| [`design/fixtures/csv/README.md`](design/fixtures/csv/README.md) | Sample bank statements |

## License

Released under the [MIT License](LICENSE).
