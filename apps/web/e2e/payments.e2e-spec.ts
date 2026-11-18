import { ROLE_LABEL } from "@fa/shared";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { signInAs, userFor } from "./users";
import { createVendorPayout, daysAgo, JOINED_DAYS_AGO, LEFT_AFTER_DAYS, type VendorPayoutFixture } from "./vendor-payout-fixture";

// The pending-amount strip above the Payments tabs (T-778, D-103): its two parts are the totals the
// Outstanding and Vendor payments tabs show, and the total is their sum. The sums themselves are
// checked against the data in the API e2e suite (`apps/api/test/payments.e2e-spec.ts`).

/** The big number of a stat card, found by its label (a regular expression source); the label sits in its own row. */
const valueOf = (scope: Locator | Page, label: string) => scope.locator("p", { hasText: new RegExp(`^${label}$`) }).locator("xpath=parent::div/following-sibling::p[1]");

/** "₹1,23,456.78" → paise. */
const toPaise = (text: string) => Math.round(Number(text.replace(/[^\d.]/g, "")) * 100);

for (const role of ["BOSS", "ACCOUNTS", "MANAGER"] as const) {
  test(`pending amount strip for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await signInAs(page, role);

    // The strip and the tabs are one agency-wide total: another spec adding a vendor payout between two reads moves
    // both, so the whole comparison is repeated until one pass reads a steady set of numbers.
    await expect(async () => {
      await page.goto("/payments");
      const strip = page.getByRole("region", { name: "Pending amount" });
      const clients = valueOf(strip, "Clients owe us");
      const vendors = valueOf(strip, "We owe vendors");
      const total = valueOf(strip, "Total pending");
      await expect(total).toHaveText(/₹/);
      const [c, v, t] = [toPaise(await clients.innerText()), toPaise(await vendors.innerText()), toPaise(await total.innerText())];
      expect(t).toBe(c + v);

      // Each part opens its own tab, whose unfiltered total is the same number.
      await strip.getByRole("link", { name: /Clients owe us/ }).click();
      await expect(page).toHaveURL(/tab=outstanding/);
      await expect(valueOf(page, "Outstanding")).toHaveText(await clients.innerText(), { timeout: 2_000 });
      await strip.getByRole("link", { name: /We owe vendors/ }).click();
      await expect(page).toHaveURL(/tab=vendors/);
      await expect(valueOf(page, String.raw`Due \(\d+\)`)).toHaveText(await vendors.innerText(), { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    expect(errors).toEqual([]);
  });
}

test("a TL has no access to Payments and no strip", async ({ page }) => {
  await signInAs(page, "TL");
  await page.goto("/payments");
  await expect(page.getByText("No access", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Pending amount" })).toHaveCount(0);
});

// The replacement liability sheet of a vendor payout (T-851, T-1082): Accounts and the Owner record and mark a claw-back
// recovered, the Owner and Managers approve or reject. The amounts are the API's: a candidate who left on day 6 of a
// 30 day period owes 24/30 of the flat ₹50,000 payout, which is ₹40,000.

/** Opens the vendor payout's Liability sheet from the Payments > Vendor payments tab, for whoever `page` is signed in as. */
async function openLiability(page: Page, payout: VendorPayoutFixture) {
  await page.goto(`/payments?tab=vendors&q=${encodeURIComponent(payout.candidateName)}`);
  const row = page.getByRole("row").filter({ hasText: payout.candidateName });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: new RegExp(`^Replacement liability of .* to ${payout.vendorName}$`) }).click();
  return { row, sheet: page.getByRole("dialog", { name: "Replacement liability" }) };
}

/** Records the liability from the open sheet as the person who may: the day they left is `LEFT_AFTER_DAYS` days after joining. */
async function recordLiability(page: Page, sheet: Locator, note: string) {
  const form = sheet.getByRole("form", { name: "Record a liability" });
  await form.getByLabel("Day they left").fill(daysAgo(JOINED_DAYS_AGO - LEFT_AFTER_DAYS));
  await form.getByLabel("Note").fill(note);
  await form.getByRole("button", { name: "Record liability" }).click();
  await expect(page.getByText("Liability recorded. It waits for approval.")).toBeVisible();
}

test("Accounts records a liability, a Manager rejects it, Accounts records again and the Manager approves; each role gets only its buttons", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "MANAGER");
  const payout = await createVendorPayout(page, { paid: false });
  const accounts = userFor("ACCOUNTS").name;
  const manager = userFor("MANAGER").name;

  // Accounts records: nothing yet, then a card waiting for approval. Accounts cannot decide it.
  await signInAs(page, "ACCOUNTS");
  let { row, sheet } = await openLiability(page, payout);
  await expect(sheet.getByText("No liability recorded.")).toBeVisible();
  await recordLiability(page, sheet, "Left in the first week");
  const first = sheet.getByRole("listitem").first();
  await expect(first).toContainText("₹40,000");
  await expect(first).toContainText("Waiting for approval");
  await expect(first).toContainText("Candidate dropped out");
  await expect(first).toContainText("day 6 of 30");
  await expect(first).toContainText("Pro rata by days not served");
  await expect(first).toContainText(`recorded by ${accounts}`);
  await expect(first).toContainText("Left in the first week");
  await expect(first.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(first.getByRole("button", { name: "Reject" })).toHaveCount(0);
  // One live liability per payout: the form is gone while this one waits.
  await expect(sheet.getByRole("form", { name: "Record a liability" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Liability ₹40,000: waiting for approval");

  // The Manager cannot record, and a rejection needs a reason.
  await signInAs(page, "MANAGER");
  ({ row, sheet } = await openLiability(page, payout));
  await expect(sheet.getByRole("form", { name: "Record a liability" })).toHaveCount(0);
  await expect(sheet.getByRole("listitem").first().getByRole("button", { name: "Mark claw-back recovered" })).toHaveCount(0);
  await sheet.getByRole("listitem").first().getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("Give a reason to reject.")).toBeVisible();
  await sheet.getByLabel("Note").fill("The candidate was moved to another job");
  await sheet.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("Liability rejected.")).toBeVisible();
  await expect(first).toContainText("Rejected");
  await expect(first).toContainText(`Rejected by ${manager}: The candidate was moved to another job`);
  await expect(first.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // A rejected liability no longer counts: Accounts can record again.
  await signInAs(page, "ACCOUNTS");
  ({ row, sheet } = await openLiability(page, payout));
  await recordLiability(page, sheet, "Confirmed by the client");
  await expect(sheet.getByRole("listitem")).toHaveCount(2);

  // The Manager approves it. Nothing was paid, so all of it comes off what is owed and nothing is taken back.
  await signInAs(page, "MANAGER");
  ({ row, sheet } = await openLiability(page, payout));
  const live = sheet.getByRole("listitem").filter({ hasText: "Waiting for approval" });
  await expect(live).toHaveCount(1);
  await live.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Liability approved.")).toBeVisible();
  const approved = sheet.getByRole("listitem").filter({ hasText: "Confirmed by the client" });
  await expect(approved).toContainText("Approved");
  await expect(approved).toContainText(`Approved by ${manager}`);
  await expect(approved).toContainText("₹40,000 held back from what was owed · ₹0 to take back");
  await expect(approved.getByRole("button", { name: "Mark claw-back recovered" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Liability ₹40,000: approved");
  await expect(row).not.toContainText("to recover from the vendor");
  expect(errors).toEqual([]);
});

test("Accounts marks the claw-back of a paid payout recovered; a Manager has no such button", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "MANAGER");
  const payout = await createVendorPayout(page, { paid: true });
  const accounts = userFor("ACCOUNTS").name;

  await signInAs(page, "ACCOUNTS");
  let { row, sheet } = await openLiability(page, payout);
  await recordLiability(page, sheet, "Left before the period ended");

  // The Owner approves what Accounts recorded. The payout was paid in full, so the whole amount is to be taken back.
  await signInAs(page, "BOSS");
  ({ row, sheet } = await openLiability(page, payout));
  await sheet.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Liability approved.")).toBeVisible();
  const card = sheet.getByRole("listitem").first();
  await expect(card).toContainText("₹0 held back from what was owed · ₹40,000 to take back");
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Liability ₹40,000: approved");
  await expect(row).toContainText("₹40,000 to recover from the vendor");

  // A Manager decides liabilities but does not collect the money.
  await signInAs(page, "MANAGER");
  ({ row, sheet } = await openLiability(page, payout));
  await expect(sheet.getByRole("listitem").first()).toContainText("₹40,000 to take back");
  await expect(sheet.getByRole("button", { name: "Mark claw-back recovered" })).toHaveCount(0);

  // Accounts records the refund; the note travels with it and the button goes.
  await signInAs(page, "ACCOUNTS");
  ({ row, sheet } = await openLiability(page, payout));
  await sheet.getByLabel("Note").fill("Refund UTR 0042");
  await sheet.getByRole("button", { name: "Mark claw-back recovered" }).click();
  await expect(page.getByText("Claw-back marked as recovered.")).toBeVisible();
  await expect(sheet.getByRole("listitem").first()).toContainText(`recovered ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date())} by ${accounts}`);
  await expect(sheet.getByRole("button", { name: "Mark claw-back recovered" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Liability ₹40,000: approved");
  await expect(row).not.toContainText("to recover from the vendor");
  expect(errors).toEqual([]);
});
