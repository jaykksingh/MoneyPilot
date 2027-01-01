# MoneyPilot: Backend Plan

> **Status.** Email capture and every model-based step were removed by ADR-023. Imports are CSV bank statements only, and every finding waits for a person to confirm it. The project runs on synthetic households only (the golden Rivera household and the generated Sharma household). There is no pilot, no beta and there are no real users. Hard rules are in [HARD_RULES.md](HARD_RULES.md).

This is the implementation plan for the server side of MoneyPilot: architecture, data model, APIs, background jobs, CSV import, the planning engine, security, cost and delivery. Read it together with [DESIGN_SPEC.md](DESIGN_SPEC.md), which defines what each screen shows and the calculation rules (§6), and with `design/fixtures/rivera-household.json`, the golden data every number is tested against.

**Assumptions**
- US launch, web first, mobile (React Native) later.
- The company is operated from India.
- Two senior full-stack TypeScript engineers, plus a part-time designer.

If any assumption is wrong, see §17.

---

## 0. Summary

| Topic | Decision |
|---|---|
| Shape | **Modular monolith.** One TypeScript codebase, deployed as two processes: `api` (HTTP) and `worker` (background jobs). No microservices. |
| Language / runtime | TypeScript on Node.js 22 LTS. |
| API | Fastify 5, Zod schemas, generated OpenAPI 3.1, and a typed client shared by web and mobile. |
| Database | PostgreSQL 16 with **row-level security (RLS)** for household isolation. Drizzle ORM and SQL migrations. |
| Detection | Written rules in `packages/detection`, tested on the sample statements in `design/fixtures/csv/` (Indian and US layouts, price-change and transfer cases). |
| Jobs | **pg-boss** (a Postgres-backed queue with retries, cron and singleton keys). No Redis in the MVP. |
| Auth | Supabase Auth with TOTP MFA, reached only through our API, behind an adapter (ADR-020). Our own `users` table keyed by the auth subject. |
| Planning math | `packages/engine`: pure, deterministic TypeScript, tested against the golden fixture. **Every number comes from the engine.** |
| CSV import | Bank statements only. `packages/detection` reads the file (`parseCsv → suggestMapping → normalizeRows → detectRecurring`), and every finding waits in the review queue until a person confirms it. Categories come from written rules. Email capture and all model-based steps were removed (ADR-023). |
| Hosting | Supabase for Postgres, Auth and Storage (ADR-020). Where the api, worker and web run is still open (ADR-012); the AWS layout in §2 and §4 is the proposal for it, and nothing is deployed yet. |
| Not built | Moving money (FR-12), bank connections until P1 evidence (FR-08), email capture (removed, ADR-023). |

**MVP backend scope** (Days 31–60): households and invites, items and schedules, occurrences, the planning engine and plan API, calendar, goals and proposals, tasks, renewals, reminders, CSV import with the review queue, privacy controls, audit log, and billing.
**P1** (evidence-gated): bank connections (Plaid) behind the adapter, mobile push, realtime updates.

---

## 1. Requirements → backend modules

| Requirement | Module(s) | Section |
|---|---|---|
| FR-01 Household + partner invite | `households`, `auth` | §6 |
| FR-02 Income, bills, recurring | `items`, `schedules` | §7.1 |
| FR-03 Shared calendar | `items`, `engine` (`calendar`) | §7.1, §7.2 |
| FR-04 Goals + planned expenses | `goals`, `proposals` | §7.3 |
| FR-05 Owners + tasks | `items`, `tasks` | §7.4 |
| FR-06 Reminders | `notify` | §7.6 |
| FR-07 CSV import | `imports`, `detection` | §7.7 |
| FR-08 Bank connection (P1) | `bank` adapter | §7.12 |
| FR-09 Recurring and price-change detection | `detection`, `engine` (flags) | §7.2, §7.7 |
| FR-10 Summaries | Removed (ADR-023) | §7.9 |
| FR-11 Suggested dates, action plan | `engine` (what-if, shortfall options) | §7.2 |
| FR-13 Email capture | Removed (ADR-023) | §7.8 |
| FR-14 Subscriptions & renewals | `items` (`renewal_details`), `engine` (renewals) | §7.5 |
| NFR privacy, security, audit | `privacy`, `audit`, platform | §7.11, §10 |
| Billing | `billing` | §7.10 |

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Clients
    W[Web app<br/>Next.js on Vercel]
    M[Mobile app<br/>React Native, later]
  end
  subgraph AWS us-east-1
    API[api<br/>Fastify on ECS Fargate]
    WK[worker<br/>pg-boss on ECS Fargate]
    DB[(PostgreSQL 16<br/>RDS Multi-AZ, RLS)]
    S3[(S3<br/>CSV, exports<br/>SSE-KMS)]
    KMS[KMS<br/>token envelope keys]
    SES[SES<br/>send]
    SM[Secrets Manager]
  end
  AUTH[Supabase Auth<br/>auth + MFA<br/>via our API only]
  PAY[Billing provider]

  W -->|JWT| API
  M -->|JWT| API
  API --> DB
  WK --> DB
  API -->|enqueue jobs in same txn| DB
  API --> S3
  WK --> S3
  WK --> KMS
  WK --> SES
  PAY -->|webhooks| API
  AUTH -->|JWKS| API
```

**Principles**
1. **One database, one source of truth.** Jobs are rows in Postgres (pg-boss), enqueued in the same transaction as the data change. That gives us the outbox pattern for free.
2. **The household is the tenant.** Every household-owned row has `household_id`, and RLS enforces isolation even if application code has a bug.
3. **Deterministic core.** The engine computes every number. Categories come from written rules, and every detected item waits for a person to confirm it.
4. **Idempotent everything.** Webhooks, jobs and imports each have a natural unique key.
5. **Minimize what we store.** No full account numbers, no raw CSV after processing.

### 2.1 Repository layout (pnpm workspaces + Turborepo)

```
apps/
  web/                 Next.js (App Router). UI only; talks to api.
  mobile/              React Native CLI app, no Expo (after web validation; ADR-016)
  api/                 Fastify server: routes, auth, validation, webhooks
  worker/              pg-boss workers + cron schedules
packages/
  engine/              Pure planning math (no I/O). Golden + property tests.
  db/                  Drizzle schema, SQL migrations, RLS policies, seed (fixture loader)
  contracts/           Zod schemas → OpenAPI; generated TS client for web/mobile
  format/              Money/date formatting per DESIGN_SPEC §7 (shared by web + mobile)
  detection/           CSV parsing, column mapping, merchant normalization, categories, recurring detection
  review-rules/        Turns a confirmed finding into an item change (`itemFromFields`, `planUpdate`, `snapshotMatches`)
  notify/              Reminder, invite and sign-in email and push rendering + delivery adapters
  billing/             Provider adapter + entitlements
  bank/                Provider adapter interface (P1, disabled)
  crypto/              KMS envelope encryption helpers
  observability/       OpenTelemetry, pino logger with redaction
infra/                 AWS CDK app (TypeScript)
design/                tokens, fixtures (existing)
docs/                  DESIGN_SPEC.md, BACKEND_PLAN.md, ADRs
```

Dependency rules, enforced with a lint rule:
- `engine` depends on nothing internal.
- Apps may depend on packages; packages never depend on apps.
- Only `worker` imports `crypto` decryption.

---

## 3. Tech stack and reasons

| Concern | Choice | Why | Alternative |
|---|---|---|---|
| HTTP framework | Fastify 5 + `fastify-type-provider-zod` | Fast, schema-first, OpenAPI generation | NestJS (heavier), Hono |
| Validation & contracts | Zod → OpenAPI 3.1 → `openapi-typescript` client | One schema serves runtime validation, docs and client types | tRPC (TS-only; harder for third parties) |
| ORM / migrations | Drizzle ORM + drizzle-kit; RLS in raw SQL migrations | SQL-first, transparent queries, works with `SET LOCAL` | Prisma (RLS is awkward), Kysely |
| Database | PostgreSQL 16 (RDS Multi-AZ in prod) | RLS, JSONB, strong consistency, pg-boss | Neon/Supabase for a cheaper start |
| Jobs / cron | pg-boss | Transactional enqueue, retries, cron, singleton keys, no extra infra | SQS + EventBridge when scale demands |
| Dates | `@js-temporal/polyfill` (`PlainDate`, `ZonedDateTime`) | Date-only bill logic without timezone bugs | date-fns-tz |
| Recurrence | RFC 5545 RRULE via the `rrule` library | Standard; covers all our schedules | Custom schedule JSON |
| Auth | Supabase Auth (email + password, Sign in with Google, TOTP MFA), called only by the API; access tokens verified with Supabase’s JWKS (ADR-020) | The product runs end to end before any AWS account exists; clients never hold provider keys | AWS Cognito (ADR-017, parked), Auth0, Clerk |
| Files | S3 + SSE-KMS, presigned uploads | Standard, cheap, encrypted | — |
| Notification email | Amazon SES (reminders, invites and sign-in codes, with configuration sets for events) | Cheap; delivery events via SNS | Postmark |
| Push (later) | Firebase Cloud Messaging via `@react-native-firebase/messaging` (FCM for Android, APNs through FCM for iOS) | No Expo dependency | Direct APNs + FCM from the worker, OneSignal |
| Secrets / keys | AWS Secrets Manager + KMS | Envelope encryption for bank-connection tokens | HashiCorp Vault |
| IaC | AWS CDK (TypeScript) | One language across the stack | Terraform |
| CI/CD | GitHub Actions → ECR → ECS; Vercel for web | Simple | — |
| Observability | OpenTelemetry → Grafana Cloud (or Datadog); Sentry; pino logs | Vendor-neutral traces | — |
| Product analytics | PostHog. Events carry **no amounts, names or merchant strings** | Funnels and retention | — |

---

## 4. Environments, hosting, CI/CD

| Env | Purpose | Data |
|---|---|---|
| `local` | Docker Compose: Postgres 16, MinIO (S3), Mailpit (SMTP) | Fixture seed (`rivera-household.json`) |
| `dev` | Shared integration, auto-deploy from `main` | Synthetic only |
| `staging` | Production-like | Synthetic only |
| `prod` | Described as design only. There are no real users and no real data. | Access would be via break-glass only. |

- **Region:** AWS `us-east-1` for all US data, including backups. India households live on a separate India stack in `ap-south-1` (ADR-022).
- **Network:** API and worker run in private subnets behind an ALB; RDS runs in isolated subnets. Egress goes through a NAT gateway. Webhooks reach the ALB on dedicated paths, each verified (§8.4).
- **Deploys:**
  - The pipeline runs lint → typecheck → unit → integration (Testcontainers Postgres, including RLS tests) → build images → migrate (a gated step using the `mp_migrator` role) → rolling deploy to api and worker.
  - Migrations are backward-compatible (expand, then contract) so a rolling deploy never breaks.
- **Secrets:** stored in Secrets Manager and injected into ECS tasks. Nothing secret is kept in env files in the repo.
- **Backups:** RDS automated backups with point-in-time recovery (PITR) for 14 days, plus a weekly snapshot kept for 35 days. Restore drills run quarterly.

---

## 5. Data model

### 5.1 Conventions
- Primary keys are `uuid` (`gen_random_uuid()`); the audit log uses `bigserial`.
- **Money is `bigint` minor units** (cents or paise) in the household's `currency`: `USD`, or `INR` for India (ADR-022). It is set at household creation from `country` and never changes. The API returns integers. Formatting happens in `packages/format`.
- **Dates:** due dates are `date` (household-local calendar dates); events are `timestamptz` (UTC). Every household has an IANA `timezone`.
- Every household-owned table has `household_id` with `ON DELETE CASCADE` from `households`, and RLS enabled **and forced**.
- Soft delete (`deleted_at`) only where undo or history matters (items, goals). Everything else is hard-deleted.
- Tables partners edit (`households`, `recurring_items`, `occurrences`, `planned_expenses`, `goals`, `tasks`) carry `version int not null default 1`. It is incremented by a trigger on update and checked against `If-Match` (§8.1). The DDL below shows it on `recurring_items`; add it to the others the same way.
- Never store: full account or policy numbers (last 4 only), tokens in plaintext, card data (the billing provider holds it).

### 5.2 Schema (DDL, abbreviated where obvious)

```sql
create extension if not exists pgcrypto;
create extension if not exists citext;

-- ===== Identity & households =====
create table users (
  id            uuid primary key default gen_random_uuid(),
  auth_subject  text not null unique,              -- the auth provider’s user id (Supabase `sub`)
  email         citext not null unique,
  first_name    text not null,
  last_name     text,
  timezone      text not null default 'America/New_York',
  mfa_enabled   boolean not null default false,    -- synced from verified token claims (ADR-017)
  created_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create table households (
  id                     uuid primary key default gen_random_uuid(),
  name                   text not null check (char_length(name) between 1 and 80),
  timezone               text not null,
  currency               char(3) not null default 'USD',
  cushion_cents          bigint not null default 50000 check (cushion_cents >= 0),
  primary_income_item_id uuid,                     -- FK added below
  plan                   text not null default 'free' check (plan in ('free','family_plus')),
  created_by             uuid not null references users(id),
  deletion_scheduled_for timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create table household_members (
  household_id uuid not null references households(id) on delete cascade,
  user_id      uuid not null references users(id),
  color_role   text not null check (color_role in ('partnerA','partnerB')),
  is_creator   boolean not null default false,
  joined_at    timestamptz not null default now(),
  left_at      timestamptz,
  primary key (household_id, user_id)
);
create unique index household_members_color_uq on household_members(household_id, color_role) where left_at is null;
create index household_members_user_idx on household_members(user_id) where left_at is null;

create table invites (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  email        citext not null,
  token_hash   bytea not null unique,                -- sha256 of the random token; token only in email link
  invited_by   uuid not null references users(id),
  expires_at   timestamptz not null,                 -- 7 days
  accepted_at  timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);

-- ===== Recurring items (bills, subscriptions, insurance, memberships, registrations, income) =====
create type item_direction as enum ('outflow','inflow');
create type item_kind as enum ('bill','subscription','insurance','membership','registration','loan','income','other');
create type owner_type as enum ('member','both','split');

create table recurring_items (
  id               uuid primary key default gen_random_uuid(),
  household_id     uuid not null references households(id) on delete cascade,
  direction        item_direction not null,
  kind             item_kind not null,
  category         text not null,        -- housing|utilities|childcare|transport|debt|subscription|insurance|membership|vehicle_home|income|other
  name             text not null check (char_length(name) between 1 and 80),
  provider_name    text,
  provider_domain  text,                 -- the provider's web domain, e.g. "northgate-insurance.example"
  amount_type      text not null check (amount_type in ('fixed','estimated','statement')),
  amount_cents     bigint check (amount_cents >= 0),
  rrule            text not null,        -- RFC 5545, e.g. 'FREQ=MONTHLY;BYMONTHDAY=-1'
  dtstart          date not null,
  until            date,
  weekend_rule     text not null default 'none' check (weekend_rule in ('none','prev_business_day','next_business_day')),
  owner_type       owner_type not null,
  owner_user_id    uuid references users(id),
  status           text not null default 'active' check (status in ('active','paused','ended','pending_review')),
  source           text not null check (source in ('manual','csv','bank')),
  account_last4    text check (account_last4 ~ '^[0-9A-Za-z]{2,4}$'),
  paid_from        text not null default 'account' check (paid_from in ('account','payroll')),  -- payroll = excluded from runway
  marked_possibly_unused boolean not null default false,
  subcategory      text,                 -- groups items for the possible-duplicate flag, e.g. 'music' (DESIGN_SPEC §6 rule 8)
  movable          boolean,              -- user override for shortfall option 3; null = default by kind (DESIGN_SPEC §6 rule 18)
  on_bills_page    boolean not null default true,  -- false for items that exist only as renewals (DESIGN_SPEC §6 rule 17, Q-020)
  notes            text,
  version          int not null default 1,          -- If-Match concurrency (§8.1)
  created_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  check ((owner_type = 'member') = (owner_user_id is not null)),
  check (amount_type <> 'fixed' or amount_cents is not null)
);
create index recurring_items_household_idx on recurring_items(household_id) where deleted_at is null;
create index recurring_items_domain_idx on recurring_items(household_id, provider_domain) where deleted_at is null;
alter table households add constraint households_primary_income_fk
  foreign key (primary_income_item_id) references recurring_items(id) deferrable initially deferred;

create table renewal_details (                       -- 1:1 for insurance/membership/registration/yearly subs
  item_id               uuid primary key references recurring_items(id) on delete cascade,
  household_id          uuid not null references households(id) on delete cascade,
  auto_renews           text not null default 'yes' check (auto_renews in ('yes','no','rolls_over')),
  coverage_start        date,
  coverage_end          date,
  cancel_by             date,
  decision_by           date,
  shop_around_on        date,                         -- renewal − 30 days (DESIGN_SPEC §6 rule 11)
  previous_amount_cents bigint,
  price_changed_on      date,
  document_s3_key       text                          -- e.g. a policy declarations PDF
);

create table item_amount_history (                   -- feeds estimates (rule 6) and price-change flags (rule 8)
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  item_id      uuid not null references recurring_items(id) on delete cascade,
  occurred_on  date not null,
  amount_cents bigint not null,
  source       text not null check (source in ('manual','csv','bank')),
  created_at   timestamptz not null default now(),
  unique (item_id, occurred_on, source)
);

create table occurrences (                            -- materialized ~400 days ahead (§7.1)
  id                  uuid primary key default gen_random_uuid(),
  household_id        uuid not null references households(id) on delete cascade,
  item_id             uuid not null references recurring_items(id) on delete cascade,
  scheduled_on        date not null,                  -- from the rule
  due_on              date not null,                  -- after weekend rule / manual move
  actual_amount_cents bigint,                         -- set when a statement/actual arrives
  status              text not null default 'scheduled' check (status in ('scheduled','paid','received','skipped')),
  paid_on             date,
  marked_by           uuid references users(id),
  moved_by            uuid references users(id),
  unique (item_id, scheduled_on)
);
create index occurrences_household_due_idx on occurrences(household_id, due_on);

create table planned_expenses (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references households(id) on delete cascade,
  name          text not null,
  amount_cents  bigint not null check (amount_cents > 0),
  due_on        date not null,
  owner_type    owner_type not null,
  owner_user_id uuid references users(id),
  goal_id       uuid,                                  -- paid from a goal (e.g. Tahoe trip)
  status        text not null default 'planned' check (status in ('planned','done','cancelled')),
  created_by    uuid references users(id),
  created_at    timestamptz not null default now()
);

create table balances (                                 -- starting point of the runway
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  label        text not null default 'Checking',
  amount_cents bigint not null,
  as_of        date not null,
  source       text not null check (source in ('manual','csv','bank')),
  recorded_by  uuid references users(id),
  created_at   timestamptz not null default now()
);
create index balances_latest_idx on balances(household_id, as_of desc, created_at desc);

-- ===== Goals, proposals, tasks =====
create table goals (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references households(id) on delete cascade,
  name          text not null,
  type          text not null check (type in ('savings','planned_expense')),
  target_cents  bigint not null check (target_cents > 0),
  saved_cents   bigint not null default 0 check (saved_cents >= 0),
  monthly_cents bigint not null default 0 check (monthly_cents >= 0),
  target_date   date,
  color_slot    smallint not null default 1 check (color_slot between 1 and 3),
  is_emergency_fund boolean not null default false,  -- the goal shortfall option 1 draws from (DESIGN_SPEC §5.3)
  status        text not null default 'active' check (status in ('active','reached','archived')),
  created_by    uuid references users(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);
create unique index goals_one_emergency_fund on goals(household_id) where is_emergency_fund and deleted_at is null;

create table goal_events (                              -- user-recorded deposits/withdrawals (we never move money)
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  goal_id      uuid not null references goals(id) on delete cascade,
  kind         text not null check (kind in ('deposit','withdrawal','adjustment')),
  amount_cents bigint not null,
  occurred_on  date not null,
  recorded_by  uuid references users(id),
  created_at   timestamptz not null default now()
);

create table proposals (                                -- "Ask Jordan to approve"
  id               uuid primary key default gen_random_uuid(),
  household_id     uuid not null references households(id) on delete cascade,
  kind             text not null check (kind in ('goal_change','item_change','shortfall_option','plan_option')),
  payload          jsonb not null,                    -- validated diff (contracts.ProposalPayload)
  calc_snapshot_id uuid,                              -- the math shown when proposed
  proposed_by      uuid not null references users(id),
  status           text not null default 'pending' check (status in ('pending','approved','rejected','expired','applied','superseded')),
  decided_by       uuid references users(id),
  decided_at       timestamptz,
  expires_at       timestamptz not null,              -- 7 days
  created_at       timestamptz not null default now(),
  check (decided_by is null or decided_by <> proposed_by)
);

create table tasks (
  id                 uuid primary key default gen_random_uuid(),
  household_id       uuid not null references households(id) on delete cascade,
  title              text not null check (char_length(title) between 1 and 140),
  owner_type         owner_type not null,
  owner_user_id      uuid references users(id),
  due_on             date,
  due_hint           text,                            -- "When the bill arrives, about Nov 1"
  linked_item_id     uuid references recurring_items(id) on delete set null,
  source             text not null check (source in ('user','engine','renewal','setup')),
  auto_complete_rule jsonb,                           -- e.g. {"type":"actual_amount_received","item_id":"..."}
  completed_at       timestamptz,
  completed_by       uuid references users(id),       -- null when auto-completed
  completed_reason   text,
  created_by         uuid references users(id),
  created_at         timestamptz not null default now()
);
create index tasks_open_idx on tasks(household_id, due_on) where completed_at is null;

-- ===== Review queue =====
create table extracted_items (                              -- the review queue
  id                uuid primary key default gen_random_uuid(),
  household_id      uuid not null references households(id) on delete cascade,
  source            text not null check (source = 'csv'),
  import_id         uuid,
  extractor_version text not null,                         -- detection version
  fields            jsonb not null,                        -- the finding's fields
  evidence          jsonb not null,                        -- the statement rows behind it, shown as "what we read"
  checks            jsonb not null,                        -- rule-check results
  match_item_id     uuid references recurring_items(id) on delete set null,
  match_type        text not null check (match_type in ('new','update','decision','duplicate')),
  state             text not null default 'queued' check (state in ('queued','auto_applied','confirmed','edited','ignored','expired')),
  decided_by        uuid references users(id),
  decided_at        timestamptz,
  applied_change_id uuid,
  created_at        timestamptz not null default now()
);
create index extracted_items_queue_idx on extracted_items(household_id, created_at) where state = 'queued';

create table applied_changes (                              -- undo log for confirmed changes
  id          uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  origin      text not null check (origin in ('csv','proposal','user','engine')),
  entity_type text not null,
  entity_id   uuid not null,
  before      jsonb,
  after       jsonb not null,
  applied_by  uuid references users(id),
  applied_at  timestamptz not null default now(),
  undo_until  timestamptz,                                -- now() + 30 days
  undone_at   timestamptz,
  undone_by   uuid references users(id)
);

-- ===== CSV import =====
create table imports (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  uploaded_by  uuid not null references users(id),
  s3_key       text,                                      -- deleted after processing
  filename     text not null,
  status       text not null check (status in ('uploaded','needs_mapping','processing','done','failed')),
  mapping      jsonb,                                     -- column mapping; saved per bank "fingerprint"
  row_count    int,
  error        text,
  created_at   timestamptz not null default now(),
  purged_at    timestamptz
);

create table transactions (                                -- kept 13 months for recurring detection, then purged
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references households(id) on delete cascade,
  import_id     uuid references imports(id) on delete set null,
  posted_on     date not null,
  description   text not null,
  merchant_norm text not null,
  amount_cents  bigint not null,                          -- negative = outflow
  account_label text,
  dedupe_hash   bytea not null,
  unique (household_id, dedupe_hash)
);
create index transactions_merchant_idx on transactions(household_id, merchant_norm, posted_on);

-- ===== Notifications =====
create table reminder_rules (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  item_id      uuid references recurring_items(id) on delete cascade,  -- null = household default
  offsets_days int[] not null default '{3,0}',
  channels     text[] not null default '{email}',
  also_notify_partner boolean not null default false,
  unique (household_id, item_id)
);

create table notifications (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references households(id) on delete cascade,
  user_id       uuid not null references users(id),
  kind          text not null check (kind in ('reminder','review','proposal','task','digest','security','system')),
  dedupe_key    text not null,                          -- reminder:{item}:{scheduled_on}:{offset}:{user} (DESIGN_SPEC §6 rule 12, Q-131)
  title         text not null,
  body          text not null,
  deep_link     text,
  send_at       timestamptz not null,
  status        text not null default 'scheduled' check (status in ('scheduled','sent','failed','cancelled')),
  read_at       timestamptz,
  created_at    timestamptz not null default now()
);
-- WP-15 adds item_id, scheduled_on, offset_days, due_on, attempt_at; household_id on notification_deliveries (Q-131)
create unique index notifications_dedupe_uq on notifications(household_id, dedupe_key);
create index notifications_due_idx on notifications(send_at) where status = 'scheduled';

create table notification_deliveries (
  id                  uuid primary key default gen_random_uuid(),
  notification_id     uuid not null references notifications(id) on delete cascade,
  channel             text not null check (channel in ('email','push')),
  provider_message_id text,
  status              text not null check (status in ('queued','sent','delivered','bounced','complained','failed')),
  attempts            int not null default 0,
  last_error          text,
  updated_at          timestamptz not null default now(),
  unique (notification_id, channel)
);

create table devices (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id),
  platform text not null, push_token text not null unique, created_at timestamptz not null default now(), revoked_at timestamptz);

-- ===== Engine =====
create table calc_snapshots (                              -- what "See the math" refers to
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references households(id) on delete cascade,
  engine_version text not null,
  as_of          date not null,
  inputs_hash    bytea not null,
  result         jsonb not null,                          -- PlanResult (§7.2)
  created_at     timestamptz not null default now(),
  unique (household_id, inputs_hash, engine_version)
);

-- ===== Platform =====
create table audit_events (
  id            bigserial primary key,
  household_id  uuid,                                     -- no FK: survives household deletion until purge window
  actor_user_id uuid,
  actor_type    text not null check (actor_type in ('user','system','support')),
  action        text not null,                             -- e.g. 'item.updated', 'export.requested'
  entity_type   text,
  entity_id     uuid,
  metadata      jsonb not null default '{}',               -- never secrets or amounts beyond what the UI shows
  ip            inet,
  user_agent    text,
  created_at    timestamptz not null default now()
);
create index audit_events_household_idx on audit_events(household_id, created_at desc);

create table idempotency_keys (
  key          text not null,
  user_id      uuid not null,
  request_hash bytea not null,
  response     jsonb,
  status_code  int,
  created_at   timestamptz not null default now(),
  primary key (user_id, key)
);                                                          -- purged after 24h

create table subscriptions (
  household_id             uuid primary key references households(id) on delete cascade,
  provider                 text not null,
  provider_customer_id     text not null,
  provider_subscription_id text,
  plan                     text not null,
  status                   text not null,                 -- trialing|active|past_due|canceled
  current_period_end       timestamptz,
  cancel_at                timestamptz,
  updated_at               timestamptz not null default now()
);

create table webhook_events (
  provider    text not null,
  event_id    text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  primary key (provider, event_id)
);

create table data_requests (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null,
  user_id       uuid not null,
  kind          text not null check (kind in ('export','delete_household','leave_household')),
  status        text not null check (status in ('pending','scheduled','running','done','cancelled','failed')),
  scheduled_for timestamptz,
  s3_key        text,                                      -- export archive; link expires in 24h
  completed_at  timestamptz,
  created_at    timestamptz not null default now()
);
```

### 5.3 Row-level security

There are four database roles:
- `mp_api`: RLS enforced, used by the API.
- `mp_worker`: RLS enforced, household-scoped per job.
- `mp_migrator`: owner, used for migrations only.
- `mp_analytics`: read-only, on PII-free views only.

The API opens a transaction per request and sets session variables. The worker sets `app.household_id` per job.

```sql
-- helper
create function app_user_id() returns uuid language sql stable as
$$ select nullif(current_setting('app.user_id', true), '')::uuid $$;
create function app_household_id() returns uuid language sql stable as
$$ select nullif(current_setting('app.household_id', true), '')::uuid $$;

-- applied to every household-owned table (generated in the migration for each table)
alter table recurring_items enable row level security;
alter table recurring_items force row level security;

create policy api_member_access on recurring_items for all to mp_api
  using (exists (select 1 from household_members m
                 where m.household_id = recurring_items.household_id
                   and m.user_id = app_user_id() and m.left_at is null))
  with check (exists (select 1 from household_members m
                 where m.household_id = recurring_items.household_id
                   and m.user_id = app_user_id() and m.left_at is null));

create policy worker_job_scope on recurring_items for all to mp_worker
  using (household_id = app_household_id())
  with check (household_id = app_household_id());
```

Extra rules:
- Token columns for bank connections (P1) carry **column-level grants for `mp_worker` only**. The API can never read tokens.
- `audit_events`: `INSERT` only for app roles. `UPDATE` and `DELETE` are revoked.
- **The CI test suite includes cross-household tests.** User A must get zero rows from household B on every table and endpoint. A failure blocks the merge.

---

## 6. Authentication, households and permissions

> **ADR-020 (Supabase Auth through the API) replaced ADR-017 (Cognito).** This section is current.

**Sign-up and sign-in:**
1. Supabase Auth handles email + password, Sign in with Google and TOTP MFA (ADR-020). Web and mobile never call Supabase: they call our API's `/v1/auth/*` routes (sign-up, confirm email, sign-in, refresh, sign-out, password reset, MFA enrol/challenge/verify, Google start/callback). The API talks to Supabase Auth (GoTrue REST) server-side; the publishable and secret keys exist only in the API environment.
2. The API verifies the Supabase access token on every request against Supabase's asymmetric JWKS (`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`, ES256, RS256 or EdDSA): issuer `<SUPABASE_URL>/auth/v1`, audience `authenticated`, expiry, 60 s skew. The token carries `sub`, `email`, `aal` and `amr`; it does not carry `email_confirmed_at` or the MFA factors, so bootstrap reads those from the Supabase user record (the user-editable `user_metadata` is never trusted).
3. On the first request, `POST /v1/me/bootstrap` upserts the `users` row from the verified claims; there are no auth webhooks. Email and MFA changes sync on bootstrap through `app_sync_auth_user`, and only when the user record's `email_confirmed_at` is set.

**MFA policy:**
- Encouraged at signup.
- **Required before exporting data, deleting the household, or leaving it** (step-up). The API requires a token with `aal = aal2` and an `amr` entry with method `totp` whose timestamp is at most 10 min old (ADR-018 principle, ADR-020). An enrolled factor and a password or Google sign-in (aal1) alone never satisfy step-up. MFA stays optional for everyday use. Enrolling a second authenticator needs aal2 once one is verified, and only the account's verified factor can be challenged.

**Household creation:**
- Creates the `households` row and a `household_members` row (creator → `partnerA`, `is_creator = true`) in one transaction.
- **One active household per user** (Q-085), enforced in the database (a partial unique index on active memberships). Creating or accepting into a second household returns 409 `conflict`.
- The first name comes from the bootstrap request body (untrusted display text, escaped wherever rendered); the email only ever comes from verified token claims (Q-082).

**Invites (FR-01):**
1. `POST /households/:id/invites` creates a 32-byte random token (only its sha256 is stored) and emails a link. It is limited to 1 open invite per household in the MVP (2 adults on Family Plus), with a 7-day expiry, and to 5 invites per user per day. The email escapes the household and first names. The sender comes from `packages/notify` (WP-15); until it exists, invite creation fails in production instead of pretending to send (Q-081).
2. `POST /invites/accept` requires a signed-in user whose email matches the invite (case-insensitive); otherwise it returns 403 with a "sign in with {masked email}" hint.
3. Accepting creates the membership (`partnerB`), an audit event and a notification to the creator (the notification is wired by WP-15 on `invite.accepted`, Q-087).
4. Invite failures use the standard codes: 404 `not_found`, 409 `conflict` (expired, revoked, already accepted), 403 `forbidden` with the masked-email hint (Q-080).
5. One email on two sign-in methods returns 409 for now. Account linking (WP-09) links only when both identities have a verified email (Q-083).

**Roles:**
- Both adults have equal access to household data.
- Differences:
  - Only the billing owner (the creator, transferable) manages billing.
  - A proposal must be approved by the *other* member.
- **Leave household:**
  - Their owned items are reassigned to the remaining member.
  - Their audit history stays with the household.
  - If they were the last member, use delete instead.

**Sessions:** web gets the refresh token as an httpOnly, SameSite=Lax cookie scoped to `/v1/auth` (`__Secure-` prefixed and Secure outside localhost) and the access token in the response body, held in memory; cookie-authenticated calls need `X-MP-Client: web` and a matching `Origin` (CSRF). The mobile app (React Native CLI, ADR-016) sends `X-MP-Client: mobile` (refused when an `Origin` is present), gets the refresh token in the response body, and keeps it in the iOS Keychain / Android Keystore via `react-native-keychain`. The API contract is the same for both.

---

## 7. Domain modules

### 7.1 Recurring items, schedules and occurrences (FR-02, FR-03)

- **Schedules are RRULE + `dtstart`.** Mappings:
  - Monthly on the 1st: `FREQ=MONTHLY;BYMONTHDAY=1`
  - Last day of month: `BYMONTHDAY=-1`
  - Last Friday: `FREQ=MONTHLY;BYDAY=-1FR`
  - Every other Friday: `FREQ=WEEKLY;INTERVAL=2;BYDAY=FR` with `dtstart` set to a known payday
  - Every 6 months: `FREQ=MONTHLY;INTERVAL=6;BYMONTHDAY=4`
  - Quarterly: `INTERVAL=3`
  - Yearly: `FREQ=YEARLY`
- **The UI never shows RRULE.** `packages/contracts` exposes a `Schedule` union (`monthly_day`, `monthly_last_day`, `monthly_last_weekday`, `every_n_weeks`, `every_n_months`, `yearly`), and the server converts it to and from RRULE.
- **Materialization:**
  - A `occurrences.materialize` job runs on item create/update and nightly. It keeps occurrences from 35 days back to 400 days ahead.
  - Upsert on `(item_id, scheduled_on)`.
  - When an item's schedule changes, future `scheduled` occurrences are deleted and rebuilt. Past and `paid` occurrences are never touched.
- **Weekend rule:** applied when computing `due_on`, using US federal holidays from a static table updated yearly.
- **Moving one occurrence** ("pay on Nov 6 instead"): set `due_on` and `moved_by`, leaving `scheduled_on` unchanged so the series stays intact.
- **Calendar endpoint:** reads occurrences, planned expenses and goal-transfer reminders for a month and returns the chip model described in DESIGN_SPEC §4.2.

### 7.2 Planning engine (`packages/engine`)

This implements DESIGN_SPEC §6 exactly. It is pure TypeScript with no I/O, clock or randomness. `asOf` is always an input.

```ts
// packages/engine/src/types.ts (abridged)
export type Cents = number;                         // integer; |x| < 2^53
export interface EngineInput {
  asOf: string;                                     // 'YYYY-MM-DD' household-local
  timezone: string;
  cushionCents: Cents;
  startingBalance: { cents: Cents; asOf: string };
  primaryIncomeItemId: string;
  items: ItemInput[];                               // with schedule, amount_type, history, owner, kind
  occurrences: OccurrenceInput[];                   // due_on, status, actual, paid_on
  plannedExpenses: PlannedExpenseInput[];
  goals: GoalInput[];
}
export interface PlanResult {
  engineVersion: string;
  window: { from: string; to: string; daysToPayday: number };
  runway: { date: string; endBalanceCents: Cents; events: RunwayEvent[] }[];
  lowest: { date: string; balanceCents: Cents };
  state: 'on_track' | 'shortfall';
  safeToSpendCents: Cents;                           // may be negative
  perDayCents: Cents | null;                         // floor to $5 (rule 5)
  belowCushionFrom: string | null;
  belowZeroDates: string[];
  billsBeforePayday: { count: number; totalCents: Cents; byOwner: Record<string, Cents> };
  flags: Flag[];                                     // rule 8
  decisions: Decision[];                             // ranked: what to decide this week
  shortfallOptions: Option[];                        // only when state = 'shortfall'
  math: MathLine[];                                  // drives "See the math"
}
```

| Function | Rule (DESIGN_SPEC §6) | Notes |
|---|---|---|
| `planningWindow` | 1 | Next occurrence of the primary income strictly after `asOf` (on payday, plan to the following payday). |
| `projectRunway` | 2, 7 | If the balance is older than `asOf`, apply unpaid occurrences between them. If it is more than 7 days old, raise a `stale_balance` flag. Goal transfers on the final payday are excluded. |
| `safeToSpend` | 3–5 | The lowest point excludes the final payday. Floor when positive; round the shortfall up for display. |
| `estimate` | 6 | Mean of the last 3 amounts; range = ceil((max − min)/2 to $10). Credit cards use the last statement. |
| `flags` | 8 | `not_usual_month`, `price_up`, `possible_duplicate`, `decide_by`, `not_automatic`, `estimate`, `stale_balance`. |
| `whatIf(changes)` | 9 | Changes: move an occurrence, split an expense, add a transfer, change an amount. Returns a new `PlanResult` plus a diff. |
| `shortfallOptions` | 5.3 shortfall | Generated in the spec’s fixed order. Fund move = smallest $100 multiple giving ≥ $50 a day. |
| `goalStatus`, `suggestMonthly` | 10, 16 | Reach month, behind / to set aside, suggested amount. |
| `renewalsSummary` | 11 | Yearly cost, next 90 days, price increases, could-save. |
| `billsAverages` | 17 | Monthly averages for Bills & recurring. |
| `calendarMonth` | — | Chip data for web and mobile calendars. |

- **Versioning:** `engineVersion` is semver. Any change to an output for the same input is a minor or major bump and needs updated golden tests. Results are stored in `calc_snapshots` (deduplicated by `inputs_hash`), and proposals reference the snapshot ID, so “See the math” always matches what was said.
- **Recompute triggers (Q-102):** until the queue role from Q-105 exists (WP-09), plans are computed on read (the snapshot is keyed by an input hash, so results are always current), and `plan.recompute` is only a background warm-up. After WP-09, any write to items, occurrences, balances, planned expenses or goals enqueues `plan.recompute` (a singleton per household, 2 s debounce). The plan endpoint also computes on read when the snapshot is stale, at about 5 ms for a typical household.
- **Tests:**
  - **Golden:** load `design/fixtures/rivera-household.json` and assert every value under `expected` and `scenarios.shortfall.expected`.
  - **Property** (fast-check):
    - The runway balance on day *n* equals the start plus the sum of events up to *n*.
    - Safe to spend never exceeds the lowest point.
    - Moving a bill later never lowers the lowest point within the window.
  - **DST and timezone:** households in `America/Los_Angeles` and `Pacific/Honolulu`, around November and March DST changes.

### 7.3 Goals and proposals (FR-04, Journey 3)

- Goals hold `saved_cents` (user-recorded) and `monthly_cents`. MoneyPilot only reminds; deposits are recorded by the user (`goal_events`).
- **A goal transfer reminder** is a synthetic event on the first primary payday of each month (rule 16). It is shown in the calendar and Goals screens, and it is **not** in the runway window that ends on that payday.
- **Proposal flow:**
  1. Changes that affect the shared plan are created as a `proposals` row: goal monthly amount, a shortfall option, moving a bill, deleting an item owned by the partner.
     - **Proposal-gated actions (WP-13):** on the other member's item: delete; owner, status, schedule or weekend-rule change; moving or skipping an occurrence; deleting, re-owning or re-dating a planned expense. On goals: a monthly-amount change, creating a goal with a monthly amount (created at $0 plus a pending proposal), archiving or restoring a goal with a monthly amount, withdrawals or negative adjustments from the emergency fund or any goal with a monthly amount, and target changes that cross the saved amount. Each returns 202 with the proposal. A household with one active member applies directly. At most one pending proposal per target and 20 per household. Undoing an automatic change on the partner's item stays 403 `approval_required`.
  2. The other member gets a `proposal` notification.
  3. On approve, the API re-validates the payload against current data. If the data changed and the proposal is no longer valid, it is marked `superseded`.
  4. The change is applied in one transaction, with an `applied_changes` row and an audit event.
  5. Proposals expire after 7 days.
- Low-impact edits apply immediately with an activity entry: renaming, changing reminders, changing your own items. This is a product rule kept in `packages/contracts` (`requiresApproval(change)`).

### 7.4 Tasks (FR-05)

- **Sources:**
  - `user`;
  - `engine` (one task per new flag that needs action, deduplicated by flag key);
  - `renewal` (shop-around and renew-by tasks created at the 30-day mark);
  - `setup`.
- **Auto-complete rules** (`auto_complete_rule` JSON):
  - `actual_amount_received(item)`
  - `item_reviewed(item)`
  - `proposal_decided(proposal)`

  They are evaluated by the job that handles the triggering event. A completion records `completed_reason`.
- **The nav badge** counts open tasks due within 7 days (rule 15). It is computed in the `GET /households/:id/summary` response.

### 7.5 Subscriptions and renewals (FR-14)

- Renewals are `recurring_items` with `renewal_details`. There are no separate tables, so the calendar, runway and reminders work automatically.
- `renewals.scan` runs daily per household:
  - Sets `shop_around_on` (renewal − 30 days).
  - Creates renewal tasks.
  - Schedules 30/7/0-day reminders for items billed every 6 months or less often.
  - Raises `price_up` when a new amount arrives.
- **Health insurance taken from pay** is supported as `kind = insurance` with `owner = member`, `amount_type = fixed`, and `paid_from = 'payroll'`. It is **excluded from the runway**, because it is already netted out of the paycheck. It is included in the yearly renewal totals.

### 7.6 Reminders and notifications (FR-06)

- **Scheduling:** `reminders.plan` (every 15 min, plus on occurrence change) creates `notifications` rows.
  - One row per recipient × offset × occurrence, with `send_at` = due date − offset at **09:00 household local time**, converted to UTC.
  - `dedupe_key = reminder:{item_id}:{scheduled_on}:{offset}:{user_id}` is unique per household, which prevents duplicates (NFR). `scheduled_on` is the rule date, so rebuilding occurrences never resends and a manual move updates the row in place (Q-131).
  - Monthly subscriptions get no default reminders, only an item-level rule or a price-change reminder (DESIGN_SPEC §6 rule 11, Q-134).
- **Sending:** `notifications.dispatch` (every minute) claims due rows with `FOR UPDATE SKIP LOCKED` and renders templates.
  - Sends through SES with a configuration set, then writes `notification_deliveries`.
  - Retries at 1 min, 5 min, 30 min and 2 h, then marks `failed` and shows it in the Notifications screen.
- **Delivery tracking:** SES events (Delivery, Bounce, Complaint) arrive via SNS at `/webhooks/ses-events` and update delivery status. Hard bounces disable that email channel for the user and raise a `security`/`system` notification in the app.
- **Cancel or reschedule:** when an occurrence is paid, moved or deleted, future scheduled notifications for it are cancelled and re-planned.
- **Email content rules:** no amounts in subject lines (lock-screen privacy). Bodies are allowed to show amounts and link to the app. Sent from a dedicated subdomain with SPF, DKIM and DMARC set up. Transactional mail includes an unsubscribe link for non-essential categories.
- **Push** (mobile phase): FCM registration tokens in `devices` (APNs reached through FCM), the same notification rows, `channel = push`.

### 7.7 CSV import and recurring detection (FR-07, FR-09)

The path in `packages/detection` is `parseCsv → suggestMapping → normalizeRows → detectRecurring`. Categories come from written rules (`categoryFor`). Sample statements are in `design/fixtures/csv/` (see its README).

1. **Upload:** `POST /imports` returns a presigned S3 URL (max 10 MB, `text/csv`). The client uploads, then calls `POST /imports/:id/process`.
2. **Parse:** the worker streams the file with `papaparse`, detects the delimiter and encoding, and fingerprints the header row.
   - A known bank fingerprint applies its saved mapping.
   - Otherwise the import goes to `needs_mapping`, and the UI asks which column is date, description and amount (or debit/credit).
3. **Normalize:**
   - Date formats are tried in order (MM/DD/YYYY first for the US).
   - Amount sign is normalized so outflow is negative.
   - `merchant_norm`: lowercase, strip store numbers, dates and reference IDs, then map through an alias table.
4. **Dedupe:** `dedupe_hash = sha256(household_id | posted_on | amount_cents | merchant_norm | occurrence index that day)`. Re-importing the same file is a no-op.
5. **Detect recurring:**
   - Group by `merchant_norm` and sign, over the last 13 months.
   - Cadence from median interval: weekly 7±1, biweekly 14±2, monthly 28–33, every 2 months 56–65, quarterly 85–96, every 6 months 175–190, yearly 355–375 (a yearly needs ≥ 1 prior hit and a matching description).
   - Amount stability: coefficient of variation < 10% means `fixed`, otherwise `estimated`.
   - Paychecks: inflows with a payroll keyword or regular cadence.
   - Each candidate becomes an `extracted_items` row (`source = csv`) with `match_type` new or update. These wait in the review queue (Setup screen and Imports) until a person confirms, edits or ignores them. Nothing applies by itself.
6. **Balance:** if the CSV has a running balance column, propose a `balances` row; otherwise ask the user for today’s balance.
7. **Clean up:** delete the S3 object after processing (`purged_at`), and purge transactions older than 13 months nightly.

### 7.8 Email capture (FR-13)

Removed (ADR-023). Imports are CSV bank statements only (§7.7).

#### 7.8.1 Channels

Removed (ADR-023).

#### 7.8.2 Pipeline (worker jobs)

Removed (ADR-023).

#### 7.8.3 Mailbox provider requirements

Removed (ADR-023).

### 7.9 Summaries and chat

Removed (ADR-023). No text is produced for the user by anything but fixed templates in `packages/engine`.

### 7.10 Billing and entitlements

- **Plans:** Free (one household, manual + CSV, basic calendar) and Family Plus ($7.99/mo or $59.99/yr: partner sharing\*, unlimited items, goals, reminders, renewal alerts). \*Partner sharing in Free vs Plus is an open product decision (DESIGN feature plan §10).
- `entitlements(household)` is computed from `subscriptions` and plan rules in `packages/billing`. Every gated endpoint checks it, and the UI receives entitlements in `GET /households/:id/summary`.
- **Provider:** behind an adapter. Because the company is India-based, use a **merchant of record** (e.g. Paddle or Lemon Squeezy) unless you get a Stripe account through an eligible entity. Verify eligibility first.
- Mobile in-app purchase later goes through RevenueCat, mapped to the same `subscriptions` row.
- Webhooks are verified by signature, stored in `webhook_events` (idempotent), and update `subscriptions` and `households.plan`.
- On downgrade: data stays and nothing is deleted; Plus-only features become read-only.

### 7.11 Privacy operations, audit log, retention

| Action | Behavior |
|---|---|
| **Export** | `POST /households/:id/exports` requires step-up MFA. A job builds a ZIP of CSV + JSON for each entity, plus the activity log, encrypted in S3. The download link (presigned) expires in 24 h and is emailed. Audit event recorded. |
| **Leave household** | Reassign the member’s items (§6). Membership `left_at` is set. |
| **Delete household** | Requires step-up MFA and typing the household name. Sets `deletion_scheduled_for = now + 7 days` and notifies the other member, who can cancel. When it runs: cancel billing, delete S3 objects, then delete the household (cascades). Audit events keep only a tombstone (`household_id`, action, time) for 1 year. Backups age out within 35 days (stated in the privacy policy). |
| **Account deletion** | Leave or delete the household, then the worker deletes the Supabase user via the Admin API (`DELETE /auth/v1/admin/users/:id`) with the secret key, and anonymizes `users`. |

**Retention schedule** (enforced by nightly `retention.purge`):

| Data | Kept |
|---|---|
| Transactions | 13 months |
| Notifications | 13 months |
| Idempotency keys | 24 h |
| CSV files | Until processed |
| Exports | 24 h |
| Audit events | 2 years (tombstones 1 year after deletion) |

The activity log on Members & privacy shows `audit_events` filtered to user-meaningful actions.

### 7.12 Bank connectivity adapter (P1, disabled)

```ts
interface BankProvider {
  createLinkToken(userId: string): Promise<string>;
  exchangePublicToken(token: string): Promise<BankConnection>;
  listAccounts(conn: BankConnection): Promise<BankAccount[]>;
  syncTransactions(conn: BankConnection, cursor?: string): Promise<{ added: Txn[]; removed: string[]; cursor: string }>;
  recurringStreams?(conn: BankConnection): Promise<RecurringStream[]>;
  revoke(conn: BankConnection): Promise<void>;
}
```

The first implementation is Plaid (Transactions + Recurring Transactions). Transactions feed the same `transactions` table and detection pipeline. Balances feed `balances` (`source = bank`). It stays behind a feature flag until the P1 gate (cost per household and demand) is met.

---

## 8. API

### 8.1 Conventions
- **Base URL:** `https://api.<domain>/v1`, JSON over HTTP. **Auth:** `Authorization: Bearer <Supabase access token>` (superseded by ADR-020: Cognito became Supabase Auth; sessions come from `/v1/auth/*`, see §6).
- **Money:** integer cents (`amountCents`). **Dates:** `YYYY-MM-DD`. **Timestamps:** ISO 8601 UTC. **IDs:** UUID.
- **Pagination:** cursor-based (`?limit=50&cursor=…`) → `{ data: [...], nextCursor }`.
- **Writes** accept `Idempotency-Key` (required on POSTs that create things). Repeats within 24 h return the stored response.
- **Optimistic concurrency:** resources carry `version`. `PATCH` requires `If-Match: <version>`, and a mismatch returns 409 with the current resource. Exception: `PATCH /me` is last-write-wins, since only the user edits their own profile (Q-084). This matters because partners edit the same data.
- **Errors:** RFC 9457 `application/problem+json`, e.g. `{ type, title, status, detail, code, fields? }`. Codes include `validation_failed`, `not_found`, `forbidden`, `conflict`, `entitlement_required`, `mfa_required`, `rate_limited`, `approval_required` (403: the change needs the other member's approval, §7.3), `plan_not_ready` (409: the household has no balance or primary income yet; `reason` says which).
- **Rate limits** (per user): 600 req/min overall; auth-sensitive endpoints 20/min; exports 3/day. Returns 429 with `Retry-After`. Per-minute limits are kept in memory per API instance. The daily cap is enforced in its own service by counting today’s `data_requests` (exports) rows, so it holds across instances (Q-031).
- **Problem `type`** is the relative URI `/problems/<code>`. Entitlement and MFA failures return 403 with codes `entitlement_required` and `mfa_required`; clients branch on `code`, not status (Q-030).
- OpenAPI is generated from Zod and published at `/v1/openapi.json`. The web and mobile clients are generated from it in CI. A contract test fails if a client and the server disagree.

### 8.2 Endpoints

| Method & path | Purpose | Notes |
|---|---|---|
| `POST /me/bootstrap` · `GET /me` · `PATCH /me` | User profile, timezone | |
| `POST /households` · `GET/PATCH /households/:hid` | Create, read, settings (name, cushion, primary income, timezone) | Cushion and primary income changes recompute the plan |
| `GET /households/:hid/summary` | Nav badges, entitlements, members | Polled every 60 s / on focus |
| `POST /households/:hid/invites` · `DELETE /households/:hid/invites/:id` · `POST /invites/accept` | Partner invite | |
| `POST /households/:hid/leave` | Leave | Step-up MFA |
| `GET/POST /households/:hid/items` · `GET/PATCH/DELETE /households/:hid/items/:id` | Bills, subscriptions, insurance, income | Filters: `direction`, `kind`, `category`, `owner`, `amountType` |
| `PUT /households/:hid/items/:id/renewal` | Renewal details | |
| `GET /households/:hid/items/:id/history` | Amount history (estimate explainer) | |
| `GET /households/:hid/occurrences?from&to` · `PATCH …/occurrences/:id` | List; mark paid/received, set actual, move date, skip | Move date may require a proposal |
| `GET/POST/PATCH/DELETE /households/:hid/planned-expenses[/:id]` | Planned expenses | |
| `POST /households/:hid/balances` · `GET …/balances/latest` | Starting balance | |
| **`GET /households/:hid/plan?asOf=`** | **Overview: window, runway, safe to spend, bills before payday, flags, decisions, math, `calcSnapshotId`** | Main screen payload |
| `POST /households/:hid/plan/what-if` | Recalculate with hypothetical changes | No writes |
| `GET /households/:hid/calendar?month=2026-11&owner=` | Month grid model | |
| `GET /households/:hid/renewals?category=` · `GET …/renewals/summary` | Renewals list + KPIs | |
| `GET/POST/PATCH/DELETE /households/:hid/goals[/:id]` · `POST …/goals/:id/events` | Goals; record deposit | |
| `GET /households/:hid/goals/:id/options` | Ways to stay on track (rule 10) | |
| `GET/POST /households/:hid/proposals` · `POST …/proposals/:id/approve` · `POST …/proposals/:id/reject` | Partner approval | Approver must differ from proposer |
| `GET/POST/PATCH /households/:hid/tasks[/:id]` | Tasks; complete/uncomplete | |
| `GET /households/:hid/review-items?state=queued` | Review queue (CSV findings) | |
| `POST …/review-items/:id/confirm` · `…/edit` · `…/ignore` | Decide | `edit` carries corrected fields |
| `GET /households/:hid/applied-changes` · `POST …/applied-changes/:id/undo` | Confirmed changes + undo | Within `undo_until` |
| `POST /households/:hid/imports` → presigned URL · `POST …/imports/:id/process` · `PUT …/imports/:id/mapping` · `GET …/imports/:id` | CSV import | |
| `GET /households/:hid/notifications` · `POST …/notifications/:id/read` · `GET/PUT /me/notification-preferences` | Notifications | |
| `GET/PUT /households/:hid/reminder-rules[/:itemId]` | Reminder offsets and channels | |
| `GET /households/:hid/activity` | Activity log (filtered audit) | |
| `GET /households/:hid/automation-stats` | Share of active items found automatically (CSV vs. typed) | Q-172 |
| `GET/PUT /households/:hid/sharing` · `POST …/members/:uid/reminders` | Members & privacy | Q-177 |
| `POST /households/:hid/invites/:id/resend` | New token on the same open invite | Q-179 |
| `POST /households/:hid/exports` · `GET …/exports/:id` | Export | Step-up MFA |
| `POST /households/:hid/deletion` · `DELETE /households/:hid/deletion` | Schedule / cancel deletion | Step-up MFA |
| `GET /households/:hid/billing` · `POST …/billing/checkout` · `POST …/billing/portal` | Plan management | Billing owner |
| `GET /households/:hid/events` (SSE, P1) | Realtime invalidation (`plan.updated`, `review.created`, …) | Postgres LISTEN/NOTIFY fan-out |

### 8.3 Key payloads

> The examples below are abridged. The plan, what-if and calendar responses mirror the engine's `FullPlanResult` field names (Q-100); the Zod contracts in `packages/contracts/src/planning` and the generated OpenAPI are the source of truth for exact shapes. A plan read before onboarding returns 409 `plan_not_ready` with a `reason` (Q-101). `asOf` is limited to household-local today ±400 days, and only today's plan is stored as a snapshot (WP-12 security review).

**`GET /v1/households/:hid/plan`** (abridged; the values match the fixture):

```json
{
  "calcSnapshotId": "0d9f…",
  "engineVersion": "1.0.0",
  "asOf": "2026-10-27",
  "window": { "from": "2026-10-27", "to": "2026-11-06", "daysToPayday": 10 },
  "state": "on_track",
  "safeToSpendCents": 100701,
  "perDayCents": 10000,
  "lowest": { "date": "2026-11-05", "balanceCents": 150701 },
  "cushionCents": 50000,
  "billsBeforePayday": { "count": 8, "totalCents": 479299, "byOwner": { "m-sam": 179399, "m-jordan": 299900 } },
  "runway": [
    { "date": "2026-10-29", "endBalanceCents": 301100, "events": [ { "type": "bill", "itemId": "b-car", "name": "Car payment", "amountCents": -38900 } ] }
  ],
  "flags": [ { "type": "not_usual_month", "itemId": "b-carins", "occurrenceDate": "2026-11-04" } ],
  "decisions": [
    { "id": "dec-carins", "kind": "not_usual_month", "ownerUserId": "m-jordan", "impact": { "whatIf": "move_to_payday", "safeToSpendCents": 169101 },
      "templateText": "This twice-yearly bill causes the lowest point before payday." }
  ],
  "math": [
    { "label": "Lowest projected balance", "date": "2026-11-05", "amountCents": 150701 },
    { "label": "Cushion", "amountCents": -50000 },
    { "label": "Safe to spend", "amountCents": 100701, "total": true }
  ]
}
```

**`POST /v1/households/:hid/plan/what-if`**

```json
{ "changes": [ { "type": "move_occurrence", "occurrenceId": "…", "toDate": "2026-11-06" } ] }
→ { "before": { "safeToSpendCents": 100701 }, "after": { "safeToSpendCents": 169101, "lowest": { … } }, "diff": [ … ] }
```

**`GET /v1/households/:hid/review-items`** item:

```json
{
  "id": "…", "source": "csv", "matchType": "update", "matchItemId": "r-renters",
  "fields": { "providerName": "Northgate Home Insurance", "amountCents": 16800, "cadence": "yearly", "direction": "outflow" },
  "evidence": [ { "field": "amountCents", "quote": "12/01/2026  NORTHGATE HOME INS  168.00" } ],
  "effect": { "summary": "Updates Renters insurance and flags a $19 increase.", "planDelta": { "safeToSpendCents": 0 } }
}
```

### 8.4 Webhooks (all idempotent via `webhook_events`)

| Path | Verification |
|---|---|
| `/webhooks/ses-events` | SNS message signature + topic ARN allowlist |
| `/webhooks/billing` | Provider signature |

---

## 9. Background jobs (pg-boss)

| Job | Trigger | Concurrency / key | Retry |
|---|---|---|---|
| `plan.recompute` | Data change (debounced 2 s) | Singleton per household | 3× expo |
| `occurrences.materialize` | Item change; nightly 02:00 UTC | Singleton per item | 5× |
| `reminders.plan` | Every 15 min; occurrence change | Singleton per household | 5× |
| `notifications.dispatch` | Every minute | `SKIP LOCKED` batches of 100 | Per delivery: 1 m, 5 m, 30 m, 2 h |
| `renewals.scan` | Daily 08:00 household local | Per household | 3× |
| `tasks.auto_complete` | Events | Per task | 3× |
| `imports.process` | API call | Singleton per import | 3× |
| `detection.recurring` | After import; weekly | Per household | 3× |
| `proposals.expire` | Hourly | — | — |
| `exports.build`, `deletion.execute` | Request / scheduled | Singleton per household | 3×, alert on failure |
| `retention.purge` | Nightly | — | — |
| `billing.sync` | Webhook | Per event | 5× |

Every job handler:
1. Sets `app.household_id` for RLS.
2. Is idempotent.
3. Records OpenTelemetry spans.
4. Moves to a dead-letter state after its final retry, with an alert.

---

## 10. Security

**Baseline:** OWASP ASVS Level 2.

| Threat | Control |
|---|---|
| Cross-household data access | Forced RLS on every table; per-request `SET LOCAL app.user_id`; CI cross-tenant tests; no service role in the API |
| Stolen bank-connection tokens (P1) | KMS envelope encryption (a data key per connection, wrapped by a CMK); decrypt only in the worker; column grants; KMS key policy limited to the worker task role; CloudTrail alerts on unusual `Decrypt` volume |
| Forged webhooks | Signature/OIDC verification; idempotency; re-read the source of truth |
| Account takeover | TOTP MFA (Supabase Auth); step-up for export and delete; new-device sign-in email; session revocation on password change |
| Malicious CSV / file upload | Size and type limits; parse in the worker only; statement files are untrusted input (HARD_RULES 9); formula-injection-safe export (prefix `=+-@` cells with `'`) |
| Data leaks in logs | pino redaction of tokens, email addresses, amounts and descriptions; no request bodies logged; Sentry `beforeSend` scrubbing |
| Insider / support access | No standing production DB access; break-glass role with MFA, time-boxed and audited; support sees only what the user shares |
| Supply chain | Lockfile, Renovate, `npm audit` / OSV in CI, pinned base images, SBOM per build |

**Other controls:**
- TLS 1.2+ everywhere, HSTS, strict CORS (web origin only), CSP on the web app.
- AES-256 at rest (RDS, S3, backups) with KMS.
- Annual penetration test, plus one before public launch.

---

## 11. Compliance checklist (design only; there are no real users. Get advice from a US privacy/fintech lawyer before any live use)

- [ ] **FTC Safeguards Rule (GLBA)**: personal finance tools can count as “financial institutions”. Treat it as applicable: written information security program, a named qualified individual, risk assessment, MFA, encryption, incident response plan, vendor oversight, and FTC breach notification (500+ consumers).
- [ ] **State privacy laws** (CCPA/CPRA and others, depending on thresholds): notice at collection, access, delete and correct rights, no sale or sharing, sensitive data limits. **State breach notification** laws.
- [ ] **CAN-SPAM** for any non-transactional email. **TCPA** if SMS is ever added (it isn’t planned).
- [ ] **Terms:** not financial, tax or legal advice; MoneyPilot never moves money; estimates may be wrong; 18+ only.
- [ ] **App store** privacy labels (mobile phase); account deletion inside the app (Apple requirement).
- [ ] **Accessibility:** WCAG 2.2 AA (DESIGN_SPEC §8).
- [ ] **Company and payments:** confirm the billing provider’s eligibility for your entity; sales tax / VAT handled by a merchant of record.

---

## 12. Observability and service levels

- **Tracing:** OpenTelemetry auto-instrumentation (HTTP, pg and AWS SDK spans), with trace IDs passed into jobs.
- **Logs:** pino JSON with a redaction list, shipped to the log backend. **Errors:** Sentry (web, api, worker).
- **Key metrics and alerts:**

| Metric | Target / alert |
|---|---|
| API availability | 99.5% monthly (MVP); alert at 5xx > 1% for 5 min |
| `GET /plan` latency | p95 < 300 ms |
| Reminder on-time delivery | 99% sent within 10 min of `send_at`; alert on queue lag > 10 min |
| Reminder duplicates | 0 (unique key) |
| Detection | Every sample statement in `design/fixtures/csv/` passes (`packages/detection/src/samples.test.ts`) |
| Jobs | Dead-letter count > 0 → page |

- **Product metrics** (PostHog; no amounts, merchants or names in events): activation (both partners joined, ≥ 5 items, overview confirmed within 7 days), payday-habit opens, share of items found from statements, paid conversion, 30-day retention.

---

## 13. Testing strategy

| Layer | What | Tooling |
|---|---|---|
| Engine | Golden fixture (all `expected` + `scenarios`), property tests, DST cases | Vitest + fast-check |
| DB | Migrations up/down on an empty DB and on a copy of staging; **RLS cross-tenant tests for every table** | Testcontainers Postgres |
| API | Route tests per endpoint (auth, validation, entitlement, idempotency, `If-Match` conflicts); OpenAPI contract test vs generated client | Vitest + Supertest |
| Detection | Sample statements in `design/fixtures/csv/` (`packages/detection/src/samples.test.ts`), Indian and US layouts, price-change and transfer cases | Vitest |
| Jobs | Idempotency (run twice → same state), retry behavior, scheduling at DST boundaries | pg-boss in test mode |
| E2E | Seed fixture → web flows: overview values, mark paid, confirm review item, approve proposal | Playwright |
| Load | 10k households, a burst of large statement imports, reminder storm on the 1st of the month | k6 |
| Security | SAST, dependency scan, DAST on staging, pre-launch pen test | Semgrep, OSV, ZAP |

---

## 14. Cost model (estimates)

**Infrastructure:**

| Item | Estimate | Notes |
|---|---|---|
| Fixed baseline | ≈ **$300–450 / month** | RDS Multi-AZ small, 2 Fargate services, NAT, ALB, S3/SES/KMS, Vercel Pro, observability free tiers; approximate list prices, verify |
| Marginal cost per household | **< $0.10** | |

**Unit economics check:** with no per-household usage cost beyond storage and notification email, steady state stays near the marginal figure above. These are estimates for a design that has no real users.

---

## 15. Delivery plan

Delivery is by work packages on synthetic data. Each package has owned paths and checkable acceptance criteria, CI fitness checks are the contract, and a person approves at gates G1–G4 (ADR-014). There is no pilot and no beta, and there are no real users.

---

## 16. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Partner edit conflicts | Lost updates | `If-Match` versioning, proposals for shared-impact changes, activity log |
| Reminder misfires (timezone, DST, duplicates) | Missed bills | Unique dedupe key, local-time scheduling with Temporal, DST tests, delivery tracking |
| Regulatory exposure (FTC Safeguards, state laws) | Fines, trust | Treat the Safeguards Rule as applicable from day 1; counsel review before any live use |
| Payment provider eligibility from India | Can’t charge | Merchant of record, or a compliant entity; decide before any live use |

---

## 17. Decisions needed from you

1. **Hosting:** AWS as planned (stronger security story, KMS), or a leaner start on a managed Postgres (Neon or Supabase) + Render/Fly, then migrating? ADR-020 chose Supabase for now.
2. **Auth provider:** decided: Supabase Auth through our API (ADR-020, owner, 2026-11-09). It replaces AWS Cognito (ADR-017).
3. **Billing provider** for an India-based company: a merchant of record (Paddle or Lemon Squeezy) vs a Stripe account through an eligible entity.
4. Removed (ADR-023).
5. **Free vs Plus:** whether partner sharing is free (affects activation) or Plus (affects conversion).
6. **Retention periods** in §7.11 (13 months for transactions).
7. **Team size and dates:** the 30-day MVP build assumes two senior engineers.
8. **Product name and domain:** needed before any live deployment.
