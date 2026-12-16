"use client";

import {
  Button,
  ErrorBanner,
  RadioCardGroup,
  SelectField,
  StatusBanner,
  StatusChip,
  TextField,
} from "@mp/ui";
import { Check, Lock, Pencil, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { FormEvent } from "react";
import { useActiveHousehold, useSummary } from "../../../lib/api/hooks";
import { problemMessage } from "../../../lib/api/messages";
import {
  useCreateBill,
  useCreateHousehold,
  useInvite,
  useResendInvite,
} from "../../../lib/api/settings-hooks";
import type { ManualBill } from "../../../lib/api/settings-hooks";
import { useAuth } from "../../../lib/auth/AuthProvider";

import { money } from "@mp/format";
import { parseDollars } from "../../../lib/format/input";
import { rememberFormatLocale } from "../../../lib/format/locale";
import { CsvPanel } from "../imports/CsvPanel";
import { useCsvFlow } from "../imports/csv-flow";
import styles from "./setup.module.css";

type Method = "csv" | "manual";

type Country = "US" | "IN";
const COUNTRIES = [
  { value: "US", label: "United States (US dollars)" },
  { value: "IN", label: "India (Indian rupees)" },
] as const;

/** India when the browser is on India time; the United States otherwise. */
function guessCountry(): Country {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone === "Asia/Kolkata" || zone === "Asia/Calcutta" ? "IN" : "US";
}

/** Step 2 of 4: name the household. Shown only when the signed-in user has none yet. */
function CreateHousehold({ onCreated }: { onCreated: () => void }) {
  const create = useCreateHousehold();
  const { refresh } = useAuth();
  const [name, setName] = useState("");
  const [country, setCountry] = useState<Country>(guessCountry);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "" || name.trim().length > 80) {
      setProblem("Use 1 to 80 characters, like “Rivera household”.");
      return;
    }
    setProblem(null);
    create.mutate(
      { name: name.trim(), country },
      {
        onSuccess: (household) => {
          rememberFormatLocale(household.id, household.currency);
          void refresh().then(onCreated);
        },
      },
    );
  };
  return (
    <div className={styles.page}>
      <Progress step={2} />
      <h1 className={styles.title}>Name your household</h1>
      <p className={styles.subtitle}>You can invite your partner next. Each of you gets your own login.</p>
      <form className={styles.panel} onSubmit={submit} noValidate>
        <TextField
          label="Household name"
          value={name}
          error={
            problem ??
            (create.isError ? problemMessage(create.error, "We couldn’t create it. Try again.") : null)
          }
          onChange={(e) => setName(e.target.value)}
        />
        <SelectField
          label="Country"
          hint="Sets your currency and date format. You can’t change it later."
          value={country}
          options={COUNTRIES}
          onChange={(e) => setCountry(e.target.value === "IN" ? "IN" : "US")}
        />
        <div>
          <Button type="submit" disabled={create.isPending}>
            Create household
          </Button>
        </div>
      </form>
    </div>
  );
}

function Progress({ step }: { step: number }) {
  return (
    <div className={styles.head}>
      <div className={styles.stepRow}>
        <span className={styles.step}>{`Step ${step} of 4`}</span>
        <Link href="/overview" className={styles.skip}>
          Skip for now
        </Link>
      </div>
      <div className={styles.bars} aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={n <= step ? styles.barOn : styles.bar} />
        ))}
      </div>
    </div>
  );
}

function Done({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className={styles.doneRow}>
      <span className={styles.tick} aria-hidden="true">
        <Check size={12} strokeWidth={3} />
      </span>
      <span className={styles.doneText}>{children}</span>
      {action}
    </div>
  );
}

function InviteLine({ partnerName }: { partnerName: string | null }) {
  const summary = useSummary();
  const invite = useInvite();
  const resend = useResendInvite();
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const data = summary.data;
  if (!data) return null;
  if (data.openInvite) {
    const open = data.openInvite;
    return (
      <Done
        action={
          <Button
            variant="text"
            size="compact"
            disabled={resend.isPending}
            onClick={() => resend.mutate(open.id)}
          >
            Resend
          </Button>
        }
      >
        {`${open.firstName ?? open.email} invited · waiting to join`}
        {resend.isError && (
          <span className={styles.inlineError}>{problemMessage(resend.error, "Try again.")}</span>
        )}
      </Done>
    );
  }
  if (data.members.length > 1) {
    return <Done>{`${partnerName} joined`}</Done>;
  }
  return (
    <form
      className={styles.inviteForm}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
          setProblem("Enter your partner’s email address.");
          return;
        }
        setProblem(null);
        invite.mutate({ email: email.trim(), firstName: firstName.trim().slice(0, 50) || undefined });
      }}
    >
      <TextField
        label="Their first name (optional)"
        autoComplete="off"
        maxLength={50}
        value={firstName}
        onChange={(e) => setFirstName(e.target.value)}
      />
      <TextField
        label="Invite your partner"
        type="email"
        value={email}
        autoComplete="off"
        error={problem ?? (invite.isError ? problemMessage(invite.error, "The invite didn’t go out.") : null)}
        onChange={(e) => setEmail(e.target.value)}
      />
      <div>
        <Button type="submit" variant="secondary" size="compact" disabled={invite.isPending}>
          Send invite
        </Button>
      </div>
    </form>
  );
}

const REPEATS = [
  { value: "monthly", label: "Monthly" },
  { value: "every_2_weeks", label: "Every 2 weeks" },
  { value: "every_6_months", label: "Every 6 months" },
  { value: "yearly", label: "Yearly" },
] as const;

/** Lets the bottom bar ask the panel to add what is typed before moving on. Resolves false if it needs fixing. */
type Flush = MutableRefObject<(() => Promise<boolean>) | null>;

function ManualPanel({ flushRef }: { flushRef: Flush }) {
  const { me } = useAuth();
  const createBill = useCreateBill();
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [repeats, setRepeats] = useState<ManualBill["repeats"]>("monthly");
  const [firstDue, setFirstDue] = useState("");
  const [count, setCount] = useState(0);
  const [problems, setProblems] = useState<{ name?: string; amount?: string; due?: string }>({});

  const pending = name.trim() !== "" || amount.trim() !== "" || firstDue !== "";

  /** Validates what is typed and adds it. Resolves true when the bill was added. */
  const addBill = async (): Promise<boolean> => {
    const errors: typeof problems = {};
    const cents = parseDollars(amount);
    if (name.trim() === "") errors.name = "Give it a name, like Rent.";
    if (cents === null || cents <= 0) errors.amount = `Enter an amount, like ${money(215000)}.`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDue)) errors.due = "Pick the next due date.";
    setProblems(errors);
    if (Object.keys(errors).length > 0 || cents === null || !me) return false;
    try {
      await createBill.mutateAsync({
        name: name.trim(),
        amountCents: cents,
        repeats,
        firstDue,
        ownerUserId: me.id,
      });
    } catch {
      return false;
    }
    setName("");
    setAmount("");
    setFirstDue("");
    setCount((n) => n + 1);
    return true;
  };
  const add = () => void addBill();
  // Moving on with a half-typed bill would drop it silently: add a complete one, or show what is missing (§5.3).
  flushRef.current = async () => (pending ? addBill() : true);

  return (
    <section className={styles.panel} aria-label="Add a bill">
      <h2 className={styles.panelTitle}>Add a bill</h2>
      <TextField
        label="Name"
        placeholder="e.g. Rent"
        value={name}
        error={problems.name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className={styles.pair}>
        <TextField
          label="Amount"
          money
          placeholder={money(0)}
          value={amount}
          error={problems.amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <SelectField
          label="Repeats"
          value={repeats}
          options={REPEATS}
          onChange={(e) => setRepeats(e.target.value as ManualBill["repeats"])}
        />
      </div>
      <TextField
        label="Next due"
        type="date"
        value={firstDue}
        error={problems.due}
        onChange={(e) => setFirstDue(e.target.value)}
      />
      {createBill.isError && (
        <ErrorBanner title="We couldn’t add that bill.">
          {problemMessage(createBill.error, "Nothing was changed. Try again.")}
        </ErrorBanner>
      )}
      {count > 0 && <StatusBanner>{`${count} ${count === 1 ? "bill" : "bills"} added.`}</StatusBanner>}
      <div>
        <Button variant="secondary" disabled={createBill.isPending} onClick={add}>
          Add and enter another
        </Button>
      </div>
    </section>
  );
}

/** Household setup, step 3 of 4 (canvas "Mobile · Household setup"): choose how to add bills and income. */
export function SetupScreen() {
  const household = useActiveHousehold();
  const { me } = useAuth();
  const router = useRouter();
  const summary = useSummary();
  const csv = useCsvFlow();
  const [method, setMethod] = useState<Method>("csv");
  const flushManual: Flush = useRef(null);

  if (!household) return <CreateHousehold onCreated={() => router.refresh()} />;

  const partner = summary.data?.members.find((m) => m.userId !== me?.id)?.firstName ?? null;

  let cta: { label: string; disabled: boolean; busy?: boolean; hint?: string; run: () => void };
  if (method === "csv") {
    const n = csv.selectedCount;
    const progress = csv.confirming;
    cta = {
      label: progress
        ? `Confirming ${progress.finished} of ${progress.total}…`
        : `Confirm ${n} ${n === 1 ? "item" : "items"} and build my month`,
      busy: progress !== null,
      disabled: n === 0 || csv.busy,
      hint: n === 0 ? "Choose a file, then check the items to keep." : undefined,
      run: () => void csv.confirm().then((ok) => ok && router.push("/overview")),
    };
  } else {
    cta = {
      label: "Continue to your overview",
      disabled: false,
      run: () =>
        void (flushManual.current?.() ?? Promise.resolve(true)).then((ok) => ok && router.push("/overview")),
    };
  }

  return (
    <div className={`${styles.page} ${styles.split}`}>
      <div className={styles.intro}>
        <Progress step={3} />
        <h1 className={styles.title}>Add what comes in and goes out</h1>
        <p className={styles.subtitle}>MoneyPilot builds your first month from this. No bank login needed.</p>
      </div>

      <div className={styles.column}>
        <div className={styles.card}>
          <Done>
            {"Household created · "}
            <strong>{household.name}</strong>
          </Done>
          <InviteLine partnerName={partner} />
        </div>

        <RadioCardGroup<Method | "bank">
          label="How to add bills and income"
          value={method}
          onChange={(value) => value !== "bank" && setMethod(value)}
          options={[
            {
              value: "csv",
              title: "Import a bank CSV",
              icon: Upload,
              badge: <StatusChip variant="ok">Recommended</StatusChip>,
              description: "We spot repeating bills and paychecks. You confirm each one.",
            },
            {
              value: "manual",
              title: "Enter manually",
              icon: Pencil,
              description: "Start with your 5 biggest bills. Takes about 3 minutes.",
            },
            {
              value: "bank",
              title: "Connect a bank",
              icon: Lock,
              disabled: true,
              description: "Coming later. Tell us if you’d use it.",
            },
          ]}
        />
      </div>

      <div className={`${styles.column} ${styles.work}`}>
        {method === "csv" && (
          <section className={styles.panel} aria-label="Import a bank CSV">
            <CsvPanel flow={csv} />
          </section>
        )}
        {method === "manual" && <ManualPanel flushRef={flushManual} />}

        <p className={styles.privacy}>
          <Lock size={16} aria-hidden="true" />
          <span>
            Each partner has their own login. Export or delete your household’s data anytime. We never sell
            it.
          </span>
        </p>

        <div className={styles.ctaBar}>
          {cta.hint && <p className={styles.ctaHint}>{cta.hint}</p>}
          <Button
            size="mobileBar"
            className={styles.barButton}
            busy={cta.busy}
            disabled={cta.disabled}
            onClick={cta.run}
          >
            {cta.label}
          </Button>
        </div>
      </div>
    </div>
  );
}
