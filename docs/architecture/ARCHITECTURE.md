# MoneyPilot: Architecture

This document describes how the system is put together: the context, containers, components, key runtime flows, module boundaries and the architecture rules CI enforces. The detailed schema, endpoints and jobs are in [BACKEND_PLAN.md](../BACKEND_PLAN.md). Screens and calculation rules are in [DESIGN_SPEC.md](../DESIGN_SPEC.md). The reasons behind each choice are in [DECISIONS.md](DECISIONS.md).

---

## 1. System context (C4 level 1)

```mermaid
flowchart TB
  A([Partner A<br/>household creator])
  B([Partner B<br/>invited partner])
  MP[[MoneyPilot<br/>household bill planning]]
  CL[Supabase Auth<br/>sign-in, MFA<br/>via our API only<br/>superseded by ADR-020: was Cognito]
  FILE[Bank statement<br/>CSV file]
  SES[Amazon SES<br/>reminder email]
  PAY[Billing provider<br/>merchant of record]
  PL[Plaid<br/>P1, disabled]

  A -- plans, confirms, approves --> MP
  B -- plans, confirms, approves --> MP
  MP -- verifies sessions --> CL
  A -- uploads --> FILE
  FILE -- read by detection rules --> MP
  MP -- sends reminders --> SES
  MP -- subscriptions --> PAY
  MP -. transactions, P1 .-> PL
```

**What MoneyPilot never does:** move money, pay bills, give regulated financial advice, or read anyone’s mail. Statements are the only thing imported, and every finding waits for a person to confirm it. There are no real users; the project runs on synthetic households only.

---

## 2. Containers (C4 level 2)

```mermaid
flowchart LR
  subgraph Client
    WEB[apps/web<br/>Next.js on Vercel]
    MOB[apps/mobile<br/>React Native CLI, later]
  end
  subgraph AWS["AWS us-east-1"]
    ALB[ALB + WAF]
    API[apps/api<br/>Fastify · ECS Fargate]
    WRK[apps/worker<br/>pg-boss · ECS Fargate]
    PG[(PostgreSQL 16<br/>RDS Multi-AZ<br/>RLS forced)]
    S3[(S3<br/>CSV · exports<br/>SSE-KMS)]
    KMS[KMS<br/>envelope keys]
    SM[Secrets Manager]
    SESN[SES send]
  end
  WEB -- HTTPS + JWT --> ALB --> API
  MOB -- HTTPS + JWT --> ALB
  API -- SQL, SET LOCAL app.user_id --> PG
  WRK -- SQL, SET LOCAL app.household_id --> PG
  API -- enqueue in same txn --> PG
  PG -- jobs --> WRK
  API -- presigned URLs --> S3
  WRK --> S3
  WRK -- Decrypt tokens --> KMS
  API --> SM
  WRK --> SM
  WRK -- send --> SESN
```

| Container | Responsibility | Scales by |
|---|---|---|
| `apps/web` | UI only. Renders screens from the API; no business logic, no direct DB access. | Vercel |
| `apps/api` | Auth, validation, reads/writes under RLS, engine calls for plan and what-if, webhook intake (verify → enqueue). | ECS task count (CPU) |
| `apps/worker` | Every async and scheduled job: imports, recurring detection, reminders, renewals, privacy ops. The only holder of decrypted tokens (bank connections, P1). | ECS task count (queue depth) |
| PostgreSQL | System of record **and** job queue (pg-boss). | Vertical first, read replica later |
| S3 | Transient files only (CSV until processed, exports for 24 h). | — |

---

## 3. Components (C4 level 3) and dependency rules

```mermaid
flowchart TB
  subgraph apps
    web
    api
    worker
  end
  subgraph domain["packages: domain"]
    engine["engine<br/>(pure)"]
    reviewrules["review-rules<br/>(pure: apply planning)"]
    contracts
    format
    detection
  end
  subgraph infra_pkgs["packages: adapters"]
    db
    notify
    billing
    bank
    crypto
    observability
  end
  ui[packages/ui]

  web --> contracts
  web --> format
  web --> ui
  api --> contracts
  api --> engine
  api --> db
  api --> billing
  api --> observability
  worker --> engine
  worker --> db
  worker --> notify
  worker --> detection
  worker --> reviewrules
  worker --> crypto
  worker --> billing
  worker --> observability
  db --> contracts
```

**Rules** (enforced by `dependency-cruiser` in CI; see §8):
- `engine` imports nothing internal and nothing that does I/O. It has no `Date.now()` and no randomness.
- `web` never imports `db`, `engine` or `crypto`. Formatting comes from `format`; numbers come from the API.
- Only `worker` imports `crypto` decryption.
- Packages never import apps. Adapters never import each other.

### 3.1 API modules (`apps/api/src/modules/*`)

| Module | Owns tables | Key endpoints |
|---|---|---|
| `identity` | users | `/me` |
| `households` | households, household_members, invites | `/households`, invites, leave |
| `items` | recurring_items, renewal_details, item_amount_history, occurrences | items, occurrences, renewals |
| `planning` | balances, calc_snapshots, planned_expenses | `/plan`, `/plan/what-if`, `/calendar` |
| `goals` | goals, goal_events, proposals | goals, proposals |
| `tasks` | tasks | tasks |
| `review` | extracted_items, applied_changes | review items, undo |
| `imports` | imports, transactions | imports |
| `notify` | notifications, reminder_rules, devices | notifications, preferences |
| `privacy` | data_requests, audit_events (read) | exports, deletion, activity |
| `billing` | subscriptions | billing |
| `webhooks` | webhook_events | `/webhooks/*` (verify → enqueue only) |

A module may **read** another module’s tables only through that module’s service interface, never with a direct SQL join across modules. The exception is `planning`, which reads a read-only projection assembled by `items`, `goals` and `planning` repos for the engine input.

---

## 4. Key runtime flows

### 4.1 Load the overview (`GET /plan`)

```mermaid
sequenceDiagram
  participant W as web
  participant A as api
  participant P as Postgres
  participant E as engine (in-process)
  W->>A: GET /v1/households/:hid/plan (JWT)
  A->>A: verify JWT, load membership
  A->>P: BEGIN; SET LOCAL app.user_id
  A->>P: latest calc_snapshot for household
  alt snapshot fresh (no writes since)
    P-->>A: snapshot.result
  else stale or missing
    A->>P: load EngineInput projection (items, occurrences, balance, goals, planned)
    A->>E: computePlan(input, asOf)
    E-->>A: PlanResult (+ math)
    A->>P: upsert calc_snapshot (inputs_hash)
  end
  A->>P: COMMIT
  A-->>W: 200 PlanResult + calcSnapshotId
```

### 4.2 A partner edits a bill

```mermaid
sequenceDiagram
  participant W as web (Jordan)
  participant A as api
  participant P as Postgres
  participant K as worker
  W->>A: PATCH /items/:id (If-Match: 7)
  A->>P: BEGIN; check version=7; update; version=8
  A->>P: insert audit_event; enqueue occurrences.materialize + plan.recompute + reminders.plan
  A->>P: COMMIT
  A-->>W: 200 item v8
  P-->>K: jobs (same txn → never lost)
  K->>P: rebuild future occurrences; recompute snapshot; re-plan reminders
  Note over W: Sam’s web refetches on focus / 60s poll (SSE in P1) and sees new numbers
```

### 4.3 CSV statement to review queue

```mermaid
sequenceDiagram
  participant U as Person (web)
  participant A as api
  participant S as S3
  participant K as worker
  participant P as Postgres
  U->>A: POST /imports (filename)
  A-->>U: presigned URL
  U->>S: upload CSV
  U->>A: POST /imports/:id/process
  A->>P: enqueue imports.process
  K->>S: read file
  K->>K: parseCsv, suggestMapping (or ask for a mapping), normalizeRows
  K->>P: insert transactions (unique dedupe_hash)
  K->>S: delete file
  K->>K: detectRecurring
  K->>P: extracted_items (queued) + review notification
  U->>A: confirm, edit or ignore a finding
  A->>P: apply change + applied_changes (undo 30d) + plan.recompute
```

Nothing applies until a person confirms it.

### 4.4 Reminder lifecycle

```mermaid
sequenceDiagram
  participant K as worker (reminders.plan, every 15 min)
  participant P as Postgres
  participant D as worker (notifications.dispatch, every min)
  participant S as SES
  K->>P: occurrences in next 35 days × reminder_rules × recipients
  K->>P: insert notifications ON CONFLICT (dedupe_key) DO NOTHING<br/>send_at = due − offset @ 09:00 household local
  D->>P: SELECT … WHERE status='scheduled' AND send_at<=now() FOR UPDATE SKIP LOCKED
  D->>S: send (configuration set)
  D->>P: status=sent; delivery row
  S-->>D: delivery/bounce events via SNS → status update
  Note over K,P: occurrence paid/moved → cancel + re-plan future rows
```

### 4.5 Partner approval (proposal)

```mermaid
sequenceDiagram
  participant S as Sam (web)
  participant A as api
  participant P as Postgres
  participant J as Jordan (web)
  S->>A: POST /proposals {goal_change: tahoe monthly 250→313, calcSnapshotId}
  A->>P: insert proposal (pending, expires 7d) + notification for Jordan
  J->>A: POST /proposals/:id/approve
  A->>P: BEGIN; re-validate payload against current data
  alt still valid
    A->>P: apply change + applied_changes + audit; status=applied; enqueue plan.recompute
  else data changed
    A->>P: status=superseded; notify Sam
  end
  A->>P: COMMIT
```

### 4.6 CSV import

`POST /imports` (presigned URL) → the browser uploads to S3 → `POST /imports/:id/process` → `imports.process` job:
1. Parse the file and fingerprint the header row.
2. If the bank isn’t recognized, set `needs_mapping`.
3. Normalize rows, dedupe them into `transactions`, then delete the S3 object.
4. Run `detection.recurring`, which writes `extracted_items` (source csv) to the review queue. A person confirms, edits or ignores each one.

Categories come from written rules (`categoryFor` in `packages/detection`). Sample statements are in `design/fixtures/csv/`.

---

## 5. Cross-cutting concerns

| Concern | Approach |
|---|---|
| **Tenancy** | Household = tenant. Forced RLS; `withHouseholdTx` sets session vars; workers scope per job. Cross-tenant tests in CI. |
| **Consistency** | Writes and their follow-up jobs commit in one transaction (pg-boss in Postgres = transactional outbox). Partner edits use `If-Match` versions. |
| **Idempotency** | API `Idempotency-Key`; unique keys on `webhook_events`, `transactions.dedupe_hash`, `notifications.dedupe_key`, `occurrences(item_id, scheduled_on)`. Every job is safe to run twice. |
| **Time** | Temporal `PlainDate` for bill dates in the household timezone; UTC instants for events; reminders at 09:00 local; DST tests. |
| **Money** | Integer cents end to end; formatting only in `packages/format`. |
| **Errors** | `AppError` → RFC 9457 problem+json. Jobs retry with backoff, then dead-letter with an alert. |
| **Config & flags** | Typed config (Zod) from env and Secrets Manager. Feature flags in a `feature_flags` table (household-scoped) for staged rollout of the bank connection (P1). |
| **Observability** | OpenTelemetry traces across api → jobs; pino logs with redaction; Sentry; metrics and alerts per BACKEND_PLAN §12. |
| **Security** | KMS envelope encryption for tokens; step-up MFA for export and delete; webhook verification; WAF; least-privilege IAM per container. |

---

## 6. Deployment view

```mermaid
flowchart TB
  subgraph VPC["VPC · us-east-1 · 2 AZs"]
    subgraph Public
      ALB2[ALB + WAF]
      NAT[NAT gateway]
    end
    subgraph Private
      APIS[api service<br/>2+ tasks]
      WRKS[worker service<br/>2+ tasks]
    end
    subgraph Isolated
      RDS[(RDS Postgres<br/>Multi-AZ, PITR 14d)]
    end
  end
  VERCEL[Vercel · web] --> ALB2
  ALB2 --> APIS
  APIS --> RDS
  WRKS --> RDS
  APIS --> NAT
  WRKS --> NAT
  NAT --> EXT[Supabase Auth, ADR-020 supersedes Cognito · Google sign-in · Billing]
```

- **Environments:** `local` (docker compose + fakes), `dev`, `staging`, `prod`. These describe the design; there are no real users. Each is a separate CDK stack and a separate AWS account (via Organizations).
- **CI/CD:** GitHub Actions runs lint → typecheck → unit → integration (Testcontainers, RLS) → contracts drift check → build → migrate (gated) → rolling deploy. The web app deploys through Vercel previews per PR.

---

## 7. Data lifecycle

| Data | Created by | Lives in | Removed |
|---|---|---|---|
| CSV file | browser → S3 | S3 | after processing |
| Transactions | worker | `transactions` | 13 months |
| Bank-connection tokens (P1) | api callback → worker | encrypted, worker-only | on disconnect, leave or delete |
| Exports | worker | S3 | 24 h |
| Audit events | api/worker | `audit_events` | 2 years (tombstone 1 year after deletion) |

---

## 8. Architecture fitness functions (CI gates)

These checks keep the architecture intact as work packages land. A change cannot merge if any fails.

| Check | Tool | Protects |
|---|---|---|
| Dependency rules (§3) | dependency-cruiser | Layering, engine purity, token access |
| `pnpm test:rls` covers every table with `household_id` | Custom test that lists tables from `information_schema` and fails if one has no cross-tenant test | Tenancy |
| Engine golden tests equal the fixture `expected` | Vitest | Calculation correctness |
| No hex or raw px in UI code | ESLint rule + stylelint | Design fidelity |
| OpenAPI drift (generated client equals committed) | `pnpm contracts:gen --check` | API contracts |
| Migrations: timestamped, never modified after merge, forward-only | Script comparing against `main` | Safe deploys |
| No `console.*`, no PII fields in log calls | ESLint rule | Privacy |
| Bundle and query budgets (P1) | size-limit, pg_stat_statements review | Performance |
