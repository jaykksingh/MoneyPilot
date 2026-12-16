"use client";

import { Button, Card } from "@mp/ui";
import { useState } from "react";
import { useLatestCsv, useSummaryTimeZone } from "../../../lib/api/imports-hooks";
import { ConfirmDialog } from "../../../lib/components/ConfirmDialog";
import { shortDateNoYear } from "../../../lib/format/dates";
import { localDate } from "../../../lib/format/input";
import { CsvPanel, csvDialogClass } from "./CsvPanel";
import { useCsvFlow } from "./csv-flow";
import styles from "./imports.module.css";

function BankCsv() {
  const latest = useLatestCsv();
  const zone = useSummaryTimeZone();
  const [open, setOpen] = useState(false);
  const flow = useCsvFlow();
  const close = () => {
    flow.reset();
    setOpen(false);
  };
  const csv = latest.data;
  return (
    <div className={styles.csvRow}>
      <span className={styles.sourceText}>
        <span className={styles.sourceTitle}>Bank CSV</span>
        <span className={styles.sourceMeta}>
          {csv
            ? `${csv.filename} · imported ${shortDateNoYear(localDate(csv.importedAt, zone))}`
            : "No file imported yet."}
        </span>
      </span>
      <Button variant="secondary" size="compact" onClick={() => setOpen(true)}>
        Upload new
      </Button>
      {open && (
        <ConfirmDialog title="Upload a bank CSV" onCancel={close} className={csvDialogClass} size="fixed">
          <CsvPanel flow={flow} showFound={false} />
          {flow.stage === "done" && (
            <p>Anything we found is in “Review what we found”. Nothing changes until you confirm it.</p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

export function SourcesCard() {
  return (
    <Card title="Bank statements">
      <div className={styles.stack}>
        <BankCsv />
      </div>
    </Card>
  );
}

/** "What MoneyPilot keeps": what happens to an uploaded statement. */
export function ReadsCard() {
  return (
    <section className={styles.reads} aria-labelledby="reads-title">
      <h2 id="reads-title" className={styles.readsTitle}>
        What MoneyPilot keeps
      </h2>
      <ul className={styles.readsList}>
        <li>The date, amount and description of each row. The file itself is deleted once it is read.</li>
        <li>Rows older than 13 months are deleted.</li>
        <li>Nothing in your plan changes until one of you confirms it.</li>
        <li>Upload the same statement twice and nothing is added twice.</li>
      </ul>
    </section>
  );
}
