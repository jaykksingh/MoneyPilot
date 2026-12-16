# Hard rules

A change that breaks one of these is rejected. Several are enforced by lint, fitness tests or the RLS suite.

1. **Money is integer cents** (`bigint` in the database, integer `number` in TypeScript). No floats for money. Format only through `packages/format`.
2. **Bill dates are household-local `PlainDate`** (Temporal). Timestamps are UTC `timestamptz`. Never use `new Date()` for calendar logic.
3. **Tenancy:** every household-owned table has `household_id`, RLS `ENABLE` + `FORCE`, policies for `mp_api` and `mp_worker`, and a cross-household test in `pnpm test:rls`.
4. **Numbers come from `packages/engine` only.** Nothing else computes an amount or date shown to users.
5. **Never move money.** No pay, transfer or send-money endpoints, buttons or copy. Use “Mark as paid” and “Ask {partner} to approve”.
6. **UI uses tokens only.** No hex colours or raw px font sizes outside `design/` and `packages/ui/tokens`.
7. **Never store** full account or policy numbers (last 4 only) or plaintext tokens. Only `apps/worker` may decrypt tokens.
8. **Never log PII or amounts.** Use the shared logger; its redaction list is not optional.
9. **Statement files are untrusted input.** They are parsed by `packages/detection` into typed rows and nothing else; categories come from written rules, never from a model.
10. **Don’t change golden values to make tests pass.** If a fixture or a spec rule looks wrong, raise it. `design/fixtures/*` and expected values change only with a spec change.
11. **Migrations are expand/contract and never edited after merge.** File names are timestamped: `packages/db/migrations/YYYYMMDDHHMM_<wp>_<slug>.sql`.
12. **No secrets in code, tests or logs.** Use `.env.example` for new config keys.
