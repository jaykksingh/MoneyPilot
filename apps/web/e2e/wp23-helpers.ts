import type { Page } from "@playwright/test";

/** Imports has its data: queue, applied list, sources and the stat tile. */
export async function waitForImports(page: Page): Promise<void> {
  await page.getByRole("heading", { name: "Electricity bill" }).waitFor();
  await page.getByText("Internet, $70.00 due Nov 5").waitFor();
  await page.getByText("92%").waitFor();
  await page.getByText("Bank CSV", { exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
}

export async function waitForHousehold(page: Page): Promise<void> {
  await page.getByText("Statement read: 13 repeating items found").waitFor();
  await page.getByRole("switch", { name: "Bills and income found in my statements" }).waitFor();
  await page.getByText("Renews Nov 26. Covers both of you.").waitFor();
  await page.evaluate(() => document.fonts.ready);
}

export async function waitForSetup(page: Page): Promise<void> {
  await page.getByRole("heading", { name: "Add what comes in and goes out" }).waitFor();
  await page.getByText(/invited · waiting to join/).waitFor();
  await page.evaluate(() => document.fonts.ready);
}
