"use client";

import { MOCK_MODE } from "../../../lib/config";
import { useAuth } from "../../../lib/auth/AuthProvider";
import { useAutomationStats } from "../../../lib/api/imports-hooks";
import { PageHeader } from "../../../lib/components/PageHeader";
import { useOwners } from "../../../lib/owners";
import { AppliedCard } from "./AppliedCard";
import { ReviewCard } from "./ReviewCard";
import { ReadsCard, SourcesCard } from "./SourcesCard";
import styles from "./imports.module.css";

function Stat() {
  const stats = useAutomationStats();
  if (!stats.data) return null;
  const { percent, automatedCount, handCount } = stats.data;
  return (
    <div className={styles.stat}>
      <span className={styles.statValue}>{`${percent}%`}</span>
      <span className={styles.statText}>
        <span>found automatically this month</span>
        <span
          className={styles.statMeta}
        >{`${automatedCount} from statements · ${handCount} typed by hand`}</span>
      </span>
    </div>
  );
}

/** Imports: bank statements (CSV), the review queue and what was applied. */
export function ImportsScreen() {
  const owners = useOwners();
  const { me } = useAuth();
  const partner = owners?.members.find((m) => m.id !== me?.id)?.name ?? "your partner";
  return (
    <>
      <PageHeader
        overline="Imports"
        title="Let your statements fill in the bills"
        subtitle="Upload a bank statement. MoneyPilot finds salaries, bills and subscriptions. You confirm, and the plan updates."
        actions={<Stat />}
      />
      <div className={styles.body}>
        <div className={styles.main}>
          <ReviewCard />
          <AppliedCard partnerName={partner} />
        </div>
        <div className={styles.side}>
          <SourcesCard />
          <ReadsCard />
        </div>
      </div>
      {MOCK_MODE && (
        <p className={styles.footer}>
          Sample data · Company names are fictional · Confirm or Ignore to try the queue
        </p>
      )}
    </>
  );
}
