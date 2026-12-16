// The sample statements in design/fixtures/csv (ADR-023): synthetic bank files a person can upload to try the
// import, and a fixed input for detection. The files are generated; this test keeps them equal to the
// generators and checks what detection finds in them. Regenerate with `UPDATE_SAMPLES=1 pnpm --filter
// @mp/detection test`.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRiveraCsvs, type RiveraFixtureSlice } from "../testing/rivera-csv";
import { SHARMA_RECURRING, buildSharmaCsvs } from "../testing/sharma-csv";
import {
  checkMapping,
  detectRecurring,
  normalizeMerchant,
  normalizeRows,
  parseCsv,
  suggestMapping,
  type ColumnMapping,
  type NormalizedTransaction,
  type RecurringCandidate,
} from "./index";

const DIR = new URL("../../../design/fixtures/csv/", import.meta.url);
const SHARMA_ASOF = "2026-12-15";

const rivera = JSON.parse(
  readFileSync(new URL("../../../design/fixtures/rivera-household.json", import.meta.url), "utf8"),
) as RiveraFixtureSlice & { today: string };

const us = buildRiveraCsvs(rivera, rivera.today);
const india = buildSharmaCsvs(SHARMA_ASOF);

const FILES: Record<string, string> = {
  "sharma-priya-savings.csv": india.priya,
  "sharma-arjun-salary.csv": india.arjun,
  "sharma-joint.csv": india.joint,
  "rivera-sam-checking.csv": us.sam,
  "rivera-jordan-checking.csv": us.jordan,
};

if (process.env.UPDATE_SAMPLES === "1") {
  for (const [name, text] of Object.entries(FILES)) writeFileSync(new URL(name, DIR), `${text}\n`);
}

const read = (name: string) => readFileSync(new URL(name, DIR), "utf8");

/** What the import does with a file: suggest the columns, check them, read every row. */
function importFile(name: string, dateOrder: "dmy" | "mdy"): NormalizedTransaction[] {
  const parsed = parseCsv(read(name));
  const suggested = suggestMapping(parsed.headers);
  const mapping = { amountSign: "outflow_negative", ...suggested } as ColumnMapping;
  expect(checkMapping(mapping, parsed.headers), name).toBeNull();
  const out = normalizeRows(parsed.rows, mapping, { dateOrder });
  expect(out.rejected, name).toBe(0);
  expect(out.transactions).toHaveLength(parsed.rows.length);
  return out.transactions;
}

describe("sample statement files", () => {
  it("are exactly what the generators produce", () => {
    for (const [name, text] of Object.entries(FILES)) expect(read(name), name).toBe(`${text}\n`);
  });

  it("are read without a single rejected row, with the columns suggested from the headers alone", () => {
    for (const name of Object.keys(FILES)) {
      const txs = importFile(name, name.startsWith("sharma") ? "dmy" : "mdy");
      expect(txs.length, name).toBeGreaterThan(100);
    }
  });
});

describe("the Indian household's three statements (ADR-022)", () => {
  const txs = [
    ...importFile("sharma-priya-savings.csv", "dmy"),
    ...importFile("sharma-arjun-salary.csv", "dmy"),
    ...importFile("sharma-joint.csv", "dmy"),
  ];
  const found = detectRecurring(txs, SHARMA_ASOF);
  const byId = (id: string): RecurringCandidate | undefined => {
    const r = SHARMA_RECURRING.find((x) => x.id === id);
    const key = normalizeMerchant(r?.description ?? "");
    return found.find((c) => c.merchantNorm === key && c.direction === r?.direction);
  };

  it("reads day-first dates, Indian digit grouping and Dr/Cr rows to the paisa", () => {
    const salary = txs.filter(
      (t) => t.merchantNorm === normalizeMerchant("NEFT-HELIX HEALTHCARE LLP-SALARY"),
    );
    expect(salary.length).toBeGreaterThanOrEqual(12);
    expect(new Set(salary.map((t) => t.amountCents))).toEqual(new Set([11_800_000]));
    expect(salary.every((t) => t.postedOn.slice(8, 10) <= "03")).toBe(true); // the 1st, or the next weekday
    const power = txs.filter(
      (t) => t.merchantNorm === normalizeMerchant("UPI/GREENGRID POWER/ELECTRICITY BILL"),
    );
    expect(power.every((t) => t.amountCents < 0)).toBe(true);
  });

  it("finds every salary and bill with its cadence, and whether its amount is fixed", () => {
    const expected: [id: string, cadence: string, amountType: string, amountPaise: number][] = [
      ["inc-priya", "monthly", "fixed", 14_250_000],
      ["inc-arjun", "monthly", "fixed", 11_800_000],
      ["b-rent", "monthly", "fixed", 3_200_000],
      ["b-sip", "monthly", "fixed", 1_000_000],
      ["b-stream", "monthly", "fixed", 14_900],
      ["b-emi", "monthly", "fixed", 1_450_000],
      ["b-help", "monthly", "fixed", 800_000],
      ["b-mobile", "monthly", "fixed", 59_900],
      ["b-society", "monthly", "fixed", 450_000],
      ["b-school", "quarterly", "fixed", 4_200_000],
      ["b-health", "yearly", "fixed", 2_860_000],
      ["b-gas", "every_2_months", "fixed", 85_000],
      ["b-power", "monthly", "estimated", 0],
    ];
    for (const [id, cadence, amountType, amountPaise] of expected) {
      const c = byId(id);
      expect(c, id).toBeDefined();
      expect(c?.cadence, id).toBe(cadence);
      expect(c?.amountType, id).toBe(amountType);
      if (amountPaise > 0) expect(c?.amountCents, id).toBe(amountPaise);
    }
    expect(byId("inc-priya")?.kind).toBe("paycheck");
  });

  it("shows a price change as the latest amount", () => {
    const broadband = byId("b-broadband");
    expect(broadband?.cadence).toBe("monthly");
    expect(broadband?.amountCents).toBe(117_900);
  });

  it("ignores the random UPI purchases", () => {
    const allowed = new Set(
      SHARMA_RECURRING.map((r) => `${r.direction}:${normalizeMerchant(r.description)}`),
    );
    const unexpected = found.filter((c) => !allowed.has(`${c.direction}:${c.merchantNorm}`));
    expect(unexpected.map((c) => c.displayName)).toEqual([]);
  });

  it("sees the transfer to the joint account twice: once out of Priya's account, once into the joint one", () => {
    // Pairing the two sides of a transfer is not done yet; the files keep the case for when it is.
    expect(byId("t-joint-out")?.direction).toBe("outflow");
    expect(byId("t-joint-in")?.direction).toBe("inflow");
    expect(byId("t-joint-out")?.amountCents).toBe(byId("t-joint-in")?.amountCents);
  });
});
