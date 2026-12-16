"use client";

import { Button, Card, ErrorBanner, Loading, Skeleton, StatusBanner, StatusChip, SwitchRow } from "@mp/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSummary } from "../../../../lib/api/hooks";
import { useLatestCsv, useSummaryTimeZone } from "../../../../lib/api/imports-hooks";
import { problemMessage } from "../../../../lib/api/messages";
import {
  useDeletion,
  useLeave,
  useRequestExport,
  useSetSharing,
  useSharing,
} from "../../../../lib/api/settings-hooks";
import { useAuth } from "../../../../lib/auth/AuthProvider";
import { ConfirmDialog } from "../../../../lib/components/ConfirmDialog";
import { shortDate, shortDateNoYear } from "../../../../lib/format/dates";
import { localDate } from "../../../../lib/format/input";
import styles from "./household.module.css";

function SourceRow({
  title,
  meta,
  chip,
  action,
}: {
  title: string;
  meta: string;
  chip?: { variant: "ok" | "info" | "estimate" | "attention"; label: string };
  action?: React.ReactNode;
}) {
  return (
    <div className={styles.dataRow}>
      <span className={styles.memberText}>
        <span className={styles.memberName}>{title}</span>
        <span className={styles.memberMeta}>{meta}</span>
      </span>
      {chip && <StatusChip variant={chip.variant}>{chip.label}</StatusChip>}
      {action}
    </div>
  );
}

/** Connected data: one row per source. */
export function ConnectedDataCard() {
  const csv = useLatestCsv();
  const zone = useSummaryTimeZone();

  return (
    <Card title="Connected data">
      <div className={styles.rows}>
        <SourceRow
          title="Bank CSV imports"
          meta={
            csv.data
              ? `${csv.data.filename} · ${shortDateNoYear(localDate(csv.data.importedAt, zone))}`
              : "No file imported yet"
          }
          action={
            <Link href="/imports" className={styles.link}>
              Manage
            </Link>
          }
        />
        <SourceRow title="Bank connection" meta="Not available yet. Nothing is connected." />
      </div>
    </Card>
  );
}

/** "What {partner} can see from your data": switches. The partner never sees your statement files. */
export function SharingCard({ partnerName }: { partnerName: string }) {
  const sharing = useSharing();
  const setSharing = useSetSharing();
  const value = sharing.data;
  const title = `What ${partnerName} can see from your data`;
  if (!value) {
    return (
      <Card title={title}>
        {sharing.isError ? (
          <ErrorBanner title="We couldn’t load these settings." onRetry={() => void sharing.refetch()}>
            Nothing was changed.
          </ErrorBanner>
        ) : (
          <Loading label="Loading sharing settings">
            <Skeleton shape="block" height="160px" />
          </Loading>
        )}
      </Card>
    );
  }
  const toggle = (key: keyof typeof value) => (on: boolean) => setSharing.mutate({ ...value, [key]: on });
  return (
    <Card title={title}>
      <div className={styles.rows}>
        <SwitchRow
          title="Bills and income found in my statements"
          description="Needed for shared planning. If off, they’re visible only to you."
          checked={value.billsFromStatements}
          onChange={toggle("billsFromStatements")}
        />
        <SwitchRow
          title="Tasks and reminders assigned to me"
          description={`${partnerName} sees what you own and when it’s due`}
          checked={value.tasks}
          onChange={toggle("tasks")}
        />
        <SwitchRow
          title="The last 4 digits of my accounts"
          description={`Shown in ${partnerName}’s settings when on`}
          checked={value.accountLast4}
          onChange={toggle("accountLast4")}
        />
      </div>
      <p
        className={styles.note}
      >{`${partnerName} never sees your statement files, only the bills and income found in them.`}</p>
      {setSharing.isError && (
        <ErrorBanner title="We couldn’t save that.">Nothing was changed. Try again.</ErrorBanner>
      )}
    </Card>
  );
}

type Dialog = "leave" | "delete" | null;

/** Your data: export, leave, delete. Leave and delete always open a confirm dialog. */
export function YourDataCard({ partnerName }: { partnerName: string }) {
  const summary = useSummary();
  const router = useRouter();
  const { refresh } = useAuth();
  const exportData = useRequestExport();
  const leave = useLeave();
  const { schedule, cancel } = useDeletion();
  const [dialog, setDialog] = useState<Dialog>(null);
  const household = summary.data?.household;
  const scheduled = household?.deletionScheduledFor ?? null;
  const zone = useSummaryTimeZone();
  if (!household) return null;

  return (
    <Card title="Your data">
      <div className={styles.rows}>
        {scheduled && (
          <StatusBanner
            action={
              <Button
                variant="text"
                size="compact"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate()}
              >
                Cancel deletion
              </Button>
            }
          >
            {`Deletion is scheduled for ${shortDate(localDate(scheduled, zone), localDate(scheduled, zone))}. Either of you can cancel before then.`}
          </StatusBanner>
        )}
        {exportData.isSuccess && (
          <StatusBanner>Export started. We’ll email you a link that works for 24 hours.</StatusBanner>
        )}
        {exportData.isError && (
          <ErrorBanner title="We couldn’t start the export.">
            {problemMessage(exportData.error, "Nothing was changed. Try again.")}
          </ErrorBanner>
        )}
        <div className={styles.dataRow}>
          <span className={styles.memberText}>
            <span className={styles.memberName}>Export everything</span>
            <span className={styles.memberMeta}>
              Bills, renewals, goals, tasks and the activity log as CSV and JSON.
            </span>
          </span>
          <Button variant="secondary" disabled={exportData.isPending} onClick={() => exportData.mutate()}>
            Export data
          </Button>
        </div>
        <div className={styles.dataRow}>
          <span className={styles.memberText}>
            <span className={styles.memberName}>Leave the household</span>
            <span className={styles.memberMeta}>{`Bills you own move to ${partnerName}.`}</span>
          </span>
          <Button variant="destructive" label="Leave…" onClick={() => setDialog("leave")} />
        </div>
        <div className={styles.dataRow}>
          <span className={styles.memberText}>
            <span className={styles.memberName}>Delete the household</span>
            <span className={styles.memberMeta}>
              {`Deletes all data for both of you after 7 days. ${partnerName} is notified, and you’ll type the household name to confirm.`}
            </span>
          </span>
          <Button variant="destructive" label="Delete household…" onClick={() => setDialog("delete")} />
        </div>
      </div>
      {dialog === "leave" && (
        <ConfirmDialog
          title="Leave the household?"
          confirmLabel="Leave household"
          busy={leave.isPending}
          error={
            leave.isError ? problemMessage(leave.error, "You’re still in the household. Try again.") : null
          }
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            leave.mutate(undefined, {
              onSuccess: () => {
                setDialog(null);
                void refresh().then(() => router.replace("/setup"));
              },
            })
          }
        >
          <p>{`The bills you own move to ${partnerName}. You can start a new household or accept another invite afterwards.`}</p>
        </ConfirmDialog>
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete the household?"
          confirmLabel="Delete household"
          typeToConfirm={{ label: `Type “${household.name}” to confirm`, expected: household.name }}
          busy={schedule.isPending}
          error={schedule.isError ? problemMessage(schedule.error, "Nothing was deleted. Try again.") : null}
          onCancel={() => setDialog(null)}
          onConfirm={() => schedule.mutate(undefined, { onSuccess: () => setDialog(null) })}
        >
          <p>{`Everything for both of you is deleted after 7 days, and ${partnerName} is notified. Either of you can cancel before then.`}</p>
        </ConfirmDialog>
      )}
    </Card>
  );
}
