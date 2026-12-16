// WP-14 rows for the RLS world: a queued extracted item (written by the worker, as the CSV import job does) and
// an applied change (written through mp_api). Gives the cross-household tests a victim in each review table.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { inject } from "vitest";
import { createWorkerDb, type ApiDb } from "../../src/tx";

interface Seeded {
  id: string;
  creator: { id: string };
}

export interface ReviewWorldRows {
  extractedItemId: string;
  appliedChangeId: string;
}

export async function seedReviewWorld(db: ApiDb, hh: Seeded, itemId: string): Promise<ReviewWorldRows> {
  const extractedItemId = randomUUID();
  const appliedChangeId = randomUUID();
  const ctx = { userId: hh.creator.id, householdId: hh.id };
  const worker = createWorkerDb({ connectionString: inject("workerDatabaseUrl"), max: 1 });
  try {
    await worker.withJobTx(hh.id, (tx) =>
      tx.execute(sql`insert into extracted_items
          (id, household_id, source, extractor_version, fields, evidence, checks, match_item_id, match_type)
        values (${extractedItemId}, ${hh.id}, 'csv', 'csv.v1', '{"amountDueCents": 216000}',
          '[{"field":"amountDueCents","quote":"OAKWOOD APARTMENTS RENT 2160.00"}]', '{"ok": true}',
          ${itemId}, 'update')`),
    );
  } finally {
    await worker.close();
  }
  await db.withHouseholdTx(ctx, (tx) =>
    tx.execute(sql`insert into applied_changes
        (id, household_id, origin, entity_type, entity_id, before, after, applied_by, undo_until)
      values (${appliedChangeId}, ${hh.id}, 'csv', 'item', ${itemId}, '{"amountCents": 215000}',
        '{"amountCents": 216000}', ${hh.creator.id}, now() + interval '30 days')`),
  );
  return { extractedItemId, appliedChangeId };
}
