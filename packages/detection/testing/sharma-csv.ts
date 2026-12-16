// Synthetic 13-month bank statements for an Indian household (ADR-022). Deterministic: the same `asOf` always
// produces the same bytes. All people, employers, merchants, account numbers and amounts are fictional.
//
// Three accounts in three common Indian statement layouts, so mapping and parsing are exercised each way:
//   priya   "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance"
//           DD/MM/YY dates, separate withdrawal and deposit columns, plain amounts
//   arjun   "S No.,Value Date,Transaction Date,Cheque Number,Transaction Remarks,Withdrawal Amount (INR ),
//            Deposit Amount (INR ),Balance (INR )"   DD/MM/YYYY dates, Indian digit grouping (1,23,456.00)
//   joint   "Sl. No.,Transaction Date,Description,Amount,Dr / Cr,Balance"
//           DD-MM-YYYY dates, one amount column and a Dr/Cr column
// Most day-to-day spending is UPI, so each file carries random UPI purchases that detection must ignore.
// A monthly transfer from Priya's account funds the joint account: the same money appears in both files.
import { Temporal } from "@js-temporal/polyfill";

type Account = "priya" | "arjun" | "joint";

interface Recurring {
  id: string;
  account: Account;
  description: string;
  /** Positive paise. */
  amountPaise: number;
  direction: "inflow" | "outflow";
  /** monthly on a day (moved to the next weekday when it falls on a weekend), or every n months from a date. */
  schedule: { type: "monthly"; day: number } | { type: "every_n_months"; n: number; first: string };
  /** Month-by-month multipliers for a bill whose amount changes (electricity). */
  seasonal?: readonly number[];
  /** From this date on, the amount is `newAmountPaise` (a price change). */
  change?: { on: string; newAmountPaise: number };
}

/** Every repeating row in the files, with the description detection should group it by. */
export const SHARMA_RECURRING: readonly Recurring[] = [
  {
    id: "inc-priya",
    account: "priya",
    description: "NEFT CR-NIRVAAN SOFTWARE PVT LTD-SALARY",
    amountPaise: 14_250_000,
    direction: "inflow",
    schedule: { type: "monthly", day: 1 },
  },
  {
    id: "b-rent",
    account: "priya",
    description: "UPI/RENT/MEERA IYER/HOUSE RENT",
    amountPaise: 3_200_000,
    direction: "outflow",
    schedule: { type: "monthly", day: 5 },
  },
  {
    id: "b-sip",
    account: "priya",
    description: "NACH DR BLUEGROVE MUTUAL FUND SIP",
    amountPaise: 1_000_000,
    direction: "outflow",
    schedule: { type: "monthly", day: 10 },
  },
  {
    id: "b-broadband",
    account: "priya",
    description: "UPI/SKYLINE FIBER BROADBAND/BILLPAY",
    amountPaise: 99_900,
    direction: "outflow",
    schedule: { type: "monthly", day: 12 },
    change: { on: "2026-07-01", newAmountPaise: 117_900 },
  },
  {
    id: "b-stream",
    account: "priya",
    description: "UPI/STREAMLY/AUTOPAY",
    amountPaise: 14_900,
    direction: "outflow",
    schedule: { type: "monthly", day: 18 },
  },
  {
    id: "t-joint-out",
    account: "priya",
    description: "IMPS-SELF TRANSFER-JOINT AC 4417",
    amountPaise: 2_500_000,
    direction: "outflow",
    schedule: { type: "monthly", day: 3 },
  },
  {
    id: "inc-arjun",
    account: "arjun",
    description: "NEFT-HELIX HEALTHCARE LLP-SALARY",
    amountPaise: 11_800_000,
    direction: "inflow",
    schedule: { type: "monthly", day: 1 },
  },
  {
    id: "b-emi",
    account: "arjun",
    description: "ACH D- PRITHVI FINANCE CAR LOAN EMI",
    amountPaise: 1_450_000,
    direction: "outflow",
    schedule: { type: "monthly", day: 5 },
  },
  {
    id: "b-help",
    account: "arjun",
    description: "UPI/SUNITA DEVI/HOUSE HELP",
    amountPaise: 800_000,
    direction: "outflow",
    schedule: { type: "monthly", day: 7 },
  },
  {
    id: "b-mobile",
    account: "arjun",
    description: "UPI/TARANG MOBILE POSTPAID/BILLPAY",
    amountPaise: 59_900,
    direction: "outflow",
    schedule: { type: "monthly", day: 20 },
  },
  {
    id: "b-school",
    account: "arjun",
    description: "IMPS-SUNRISE PUBLIC SCHOOL-TERM FEES",
    amountPaise: 4_200_000,
    direction: "outflow",
    schedule: { type: "every_n_months", n: 3, first: "2025-04-10" },
  },
  {
    id: "b-health",
    account: "arjun",
    description: "NACH DR ARAVALI HEALTH INSURANCE PREMIUM",
    amountPaise: 2_860_000,
    direction: "outflow",
    schedule: { type: "every_n_months", n: 12, first: "2024-11-22" },
  },
  {
    id: "t-joint-in",
    account: "joint",
    description: "IMPS-PRIYA SHARMA-JOINT AC FUNDING",
    amountPaise: 2_500_000,
    direction: "inflow",
    schedule: { type: "monthly", day: 3 },
  },
  {
    id: "b-power",
    account: "joint",
    description: "UPI/GREENGRID POWER/ELECTRICITY BILL",
    amountPaise: 240_000,
    direction: "outflow",
    schedule: { type: "monthly", day: 15 },
    seasonal: [0.8, 0.85, 1.0, 1.35, 1.6, 1.55, 1.3, 1.1, 1.0, 0.9, 0.85, 0.82, 0.88],
  },
  {
    id: "b-society",
    account: "joint",
    description: "NEFT DR-LAKEVIEW RESIDENCY SOCIETY-MAINTENANCE",
    amountPaise: 450_000,
    direction: "outflow",
    schedule: { type: "monthly", day: 8 },
  },
  {
    id: "b-gas",
    account: "joint",
    description: "UPI/NAGAR PIPED GAS/BILLPAY",
    amountPaise: 85_000,
    direction: "outflow",
    schedule: { type: "every_n_months", n: 2, first: "2025-01-25" },
  },
];

const NOISE_MERCHANTS = [
  "FRESHKART GROCERY",
  "CHAI CORNER",
  "CITY MEDICALS",
  "QUICKRIDE AUTO",
  "ANNAPURNA SWEETS",
  "METRO CARD RECHARGE",
  "BOOKWORM STORES",
  "VEGGIE MANDI",
];

/** Small deterministic generator (mulberry32), the same as the US samples use. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Row {
  date: string; // ISO
  description: string;
  paise: number; // signed, outflow negative
}

const D = (iso: string) => Temporal.PlainDate.from(iso);
const cmp = Temporal.PlainDate.compare;

function nextWeekday(d: Temporal.PlainDate): Temporal.PlainDate {
  let x = d;
  while (x.dayOfWeek > 5) x = x.add({ days: 1 });
  return x;
}

function datesOf(r: Recurring, start: Temporal.PlainDate, end: Temporal.PlainDate): Temporal.PlainDate[] {
  const out: Temporal.PlainDate[] = [];
  if (r.schedule.type === "monthly") {
    let m = start.with({ day: 1 });
    while (cmp(m, end) <= 0) {
      out.push(nextWeekday(m.with({ day: Math.min(r.schedule.day, m.daysInMonth) })));
      m = m.add({ months: 1 });
    }
  } else {
    for (let d = D(r.schedule.first); cmp(d, end) <= 0; d = d.add({ months: r.schedule.n })) out.push(d);
  }
  return out.filter((d) => cmp(d, start) >= 0 && cmp(d, end) <= 0);
}

function recurringRows(r: Recurring, start: Temporal.PlainDate, end: Temporal.PlainDate): Row[] {
  return datesOf(r, start, end).map((d, i) => {
    let paise = r.amountPaise;
    if (r.seasonal) paise = Math.round((paise * (r.seasonal[i % r.seasonal.length] ?? 1)) / 100) * 100;
    if (r.change && d.toString() >= r.change.on) paise = r.change.newAmountPaise;
    return {
      date: d.toString(),
      description: r.description,
      paise: r.direction === "outflow" ? -paise : paise,
    };
  });
}

function noiseRows(start: Temporal.PlainDate, end: Temporal.PlainDate, seed: number): Row[] {
  const next = rng(seed);
  const out: Row[] = [];
  let d = start;
  for (;;) {
    d = d.add({ days: 1 + Math.floor(next() * 4) });
    if (cmp(d, end) > 0) break;
    const merchant = NOISE_MERCHANTS[Math.floor(next() * NOISE_MERCHANTS.length)] ?? "CHAI CORNER";
    const rrn = 400_000_000_000 + Math.floor(next() * 99_999_999_999);
    out.push({
      date: d.toString(),
      description: `UPI/${merchant}/${rrn}`,
      paise: -(4_000 + Math.floor(next() * 250_000)),
    });
  }
  return out;
}

const two = (n: number) => String(n).padStart(2, "0");
const plain = (paise: number) => `${Math.floor(paise / 100)}.${two(paise % 100)}`;
/** 1,23,456.00: the last three digits, then groups of two. */
function grouped(paise: number): string {
  const whole = String(Math.floor(paise / 100));
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest ? `${rest},` : ""}${last3}.${two(paise % 100)}`;
}
const quote = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Balances after each row, worked forward from an opening balance. */
function withBalances(rows: Row[], opening: number): number[] {
  let running = opening;
  return rows.map((r) => (running += r.paise));
}

export interface SharmaCsvs {
  priya: string;
  arjun: string;
  joint: string;
  asOf: string;
}

/** The three statements, each covering the 13 months that end on `asOf`. */
export function buildSharmaCsvs(asOf: string): SharmaCsvs {
  const end = D(asOf);
  const start = end.subtract({ months: 13 }).add({ days: 1 });
  const rows: Record<Account, Row[]> = {
    priya: noiseRows(start, end, 101),
    arjun: noiseRows(start, end, 202),
    joint: noiseRows(start, end, 303),
  };
  for (const r of SHARMA_RECURRING) rows[r.account].push(...recurringRows(r, start, end));
  const byDate = (a: Row, b: Row) =>
    a.date.localeCompare(b.date) || a.description.localeCompare(b.description);
  for (const list of Object.values(rows)) list.sort(byDate);

  const [y2, y4] = [(iso: string) => iso.slice(2, 4), (iso: string) => iso.slice(0, 4)];
  const dmy = (iso: string, sep: string, year: (iso: string) => string) =>
    `${iso.slice(8, 10)}${sep}${iso.slice(5, 7)}${sep}${year(iso)}`;

  const pb = withBalances(rows.priya, 41_250_000);
  const priya = [
    "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance",
    ...rows.priya.map((r, i) =>
      [
        dmy(r.date, "/", y2),
        quote(r.description),
        String(700_000_000 + i * 37),
        dmy(r.date, "/", y2),
        r.paise < 0 ? plain(-r.paise) : "",
        r.paise > 0 ? plain(r.paise) : "",
        plain(pb[i] ?? 0),
      ].join(","),
    ),
  ].join("\n");

  const ab = withBalances(rows.arjun, 28_600_000);
  const arjun = [
    "S No.,Value Date,Transaction Date,Cheque Number,Transaction Remarks,Withdrawal Amount (INR ),Deposit Amount (INR ),Balance (INR )",
    ...rows.arjun.map((r, i) =>
      [
        String(i + 1),
        dmy(r.date, "/", y4),
        dmy(r.date, "/", y4),
        "-",
        quote(r.description),
        quote(r.paise < 0 ? grouped(-r.paise) : "0.00"),
        quote(r.paise > 0 ? grouped(r.paise) : "0.00"),
        quote(grouped(ab[i] ?? 0)),
      ].join(","),
    ),
  ].join("\r\n");

  const jb = withBalances(rows.joint, 6_500_000);
  const joint = [
    "Sl. No.,Transaction Date,Description,Amount,Dr / Cr,Balance",
    ...rows.joint.map((r, i) =>
      [
        String(i + 1),
        dmy(r.date, "-", y4),
        quote(r.description),
        plain(Math.abs(r.paise)),
        r.paise < 0 ? "DR" : "CR",
        plain(jb[i] ?? 0),
      ].join(","),
    ),
  ].join("\n");

  return { priya, arjun, joint, asOf };
}
