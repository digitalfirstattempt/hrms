import { DEPOSIT_ENTRY_KIND_LABEL, DEPOSIT_KIND_LABEL, DEPOSIT_STATUS_LABEL } from "@fa/shared";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

// Deposits and advances (T-907, F-174, D-312 to D-314): money a client hands over that the agency holds. Accounts and the Owner open a
// deposit, record what happens to it, reverse a row and close it; the Manager only reads. An offset settles an unpaid invoice.

const COMPANY_GSTIN = "27AAPFU0939F1ZV";
const COMPANY_STATE = "Maharashtra";
const CLIENT_GSTIN = "27BBBBB1111B1Z5";
/** The statutory values a raise needs, the same every run so specs running in parallel never fight over the one company row. */
const COMPANY_STATUTORY = {
  legalName: "Deepa Staffing Private Limited",
  address: "12 Test Road, Pune, Maharashtra 411001",
  bankHolder: "Deepa Staffing Private Limited",
  bankName: "Test Bank",
  bankBranch: "Pune Main",
  bankAccountNumber: "000123456789",
  bankIfsc: "TEST0000001",
  sacCode: "998512",
};

/** The fee of the invoice an offset settles, in paise. */
const FEE = 1_200_000;

/** Paise as the screen shows them: 5000000 -> "₹50,000". */
const rupees = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", trailingZeroDisplay: "stripIfInteger" }).format(paise / 100);

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** A client the Manager runs, made through the API as the signed-in Manager. Returns the client and the Manager's id. */
async function makeClient(page: Page, name: string) {
  await signInAs(page, "MANAGER");
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const created = await page.request.post(`${API_URL}/clients`, {
    data: { name, managerId: me.id, gstin: CLIENT_GSTIN, address: "7 Client Lane, Pune, Maharashtra 411002", feePaise: FEE, billingDays: 0, feeModel: "PER_SELECTION" },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), `client: ${await created.text()}`).toBe(true);
  return (await created.json()) as { id: string };
}

/** Opens a deposit through the API as the signed-in person. */
async function openDeposit(page: Page, clientId: string, title: string, amountPaise: number, kind = "ADVANCE") {
  const response = await page.request.post(`${API_URL}/client-deposits`, { data: { clientId, kind, title, amountPaise, receivedOn: today() }, headers: WRITE_HEADERS });
  expect(response.ok(), `deposit: ${await response.text()}`).toBe(true);
  return (await response.json()) as { id: string };
}

/** Finds the deposit of a client in the list, checks what its row says, and opens its ledger sheet (which hides the list from the page's roles). */
async function openLedger(page: Page, clientName: string, rowShows: string[]) {
  await page.goto("/invoices/deposits");
  const box = page.getByRole("textbox", { name: "Search deposits" });
  // Retried: a search sent before the page hydrates does nothing.
  await expect(async () => {
    await box.fill(clientName);
    await box.press("Enter");
    await expect(page).toHaveURL(/[?&]q=/, { timeout: 1_000 });
  }).toPass();
  const row = page.getByRole("row").filter({ hasText: clientName });
  await expect(row).toHaveCount(1);
  for (const text of rowShows) await expect(row).toContainText(text);
  await row.getByRole("button", { name: /^Open ledger of/ }).click();
  const sheet = page.getByRole("dialog", { name: clientName });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("Accounts adds a deposit, refunds part of it, reverses the refund and closes it", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  const clientName = `Deepa Textiles ${run}`;
  const title = `Staffing deposit ${run}`;
  await makeClient(page, clientName);

  await signInAs(page, "ACCOUNTS");
  await page.goto("/invoices/deposits");
  await expect(page.getByRole("heading", { name: "Deposits and advances", level: 1 })).toBeVisible();

  // Add a deposit: pick the client, name it and give the amount received.
  await page.getByRole("button", { name: "Add deposit" }).click();
  const add = page.getByRole("dialog", { name: "Add a deposit or advance" });
  await add.getByRole("searchbox", { name: /^Client/ }).fill(clientName);
  await add.getByRole("button", { name: new RegExp(clientName) }).click();
  await add.getByLabel(/^Title/).fill(title);
  await add.getByLabel(/^Amount received/).fill("50000");
  await add.getByRole("button", { name: "Add deposit" }).click();
  await expect(page.getByText(`${DEPOSIT_KIND_LABEL.SECURITY_DEPOSIT} added.`)).toBeVisible();
  await expect(add).toBeHidden();

  // The list shows it open with its balance; the ledger has the first receipt.
  const sheet = await openLedger(page, clientName, [title, rupees(5_000_000), DEPOSIT_STATUS_LABEL.OPEN]);
  const entries = sheet.getByRole("list", { name: "Ledger entries" });
  await expect(sheet).toContainText(`Held now${rupees(5_000_000)}`);
  await expect(entries.getByRole("listitem")).toHaveCount(1);
  await expect(entries).toContainText(DEPOSIT_ENTRY_KIND_LABEL.RECEIVED);

  // Record a refund of part of it: the balance drops and the row says who and what is left.
  await sheet.getByRole("button", { name: "Record entry" }).click();
  const record = sheet.getByRole("form", { name: "Record entry" });
  await record.getByRole("combobox", { name: "What happened" }).click();
  await page.getByRole("option", { name: DEPOSIT_ENTRY_KIND_LABEL.REFUND }).click();
  await record.getByLabel(/^Amount/).fill("10000");
  await record.getByLabel("Reference").fill(`UTR${run}`.toUpperCase());
  await record.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByText("Entry recorded.")).toBeVisible();
  await expect(sheet).toContainText(`Held now${rupees(4_000_000)}`);
  const refund = entries.getByRole("listitem").filter({ hasText: DEPOSIT_ENTRY_KIND_LABEL.REFUND });
  await expect(refund).toHaveCount(1);
  await expect(refund).toContainText(`−${rupees(1_000_000)}`);
  await expect(refund).toContainText(`balance ${rupees(4_000_000)}`);
  await expect(refund).toContainText(`UTR${run}`.toUpperCase());

  // Reverse the refund with a reason: a reversal row puts the money back, and the refund reads Reversed.
  await refund.getByRole("button", { name: /^Reverse refunded of/ }).click();
  const reverse = page.getByRole("dialog", { name: "Reverse this entry?" });
  await reverse.getByLabel(/^Reason/).fill(`Refund sent to the wrong account in run ${run}`);
  await reverse.getByRole("button", { name: "Reverse", exact: true }).click();
  await expect(page.getByText("Entry reversed.")).toBeVisible();
  await expect(sheet).toContainText(`Held now${rupees(5_000_000)}`);
  await expect(refund).toContainText("Reversed.");
  await expect(refund.getByRole("button", { name: /^Reverse/ })).toHaveCount(0);
  await expect(entries.getByRole("listitem").filter({ hasText: DEPOSIT_ENTRY_KIND_LABEL.REVERSAL })).toHaveCount(1);
  await expect(entries.getByRole("listitem")).toHaveCount(3);

  // Close it: the balance left is refunded, and a closed deposit takes no more entries.
  await sheet.getByRole("button", { name: "Close deposit" }).click();
  const close = page.getByRole("dialog", { name: "Close this deposit?" });
  await expect(close).toContainText(`${rupees(5_000_000)} is still held.`);
  await close.getByRole("button", { name: "Close deposit" }).click();
  await expect(page.getByText("Deposit closed.")).toBeVisible();
  await expect(sheet).toContainText(`Held now${rupees(0)}`);
  await expect(sheet).toContainText(DEPOSIT_STATUS_LABEL.CLOSED);
  await expect(sheet.getByRole("button", { name: "Record entry" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Close deposit" })).toHaveCount(0);
  await expect(entries.getByRole("listitem").filter({ hasText: DEPOSIT_ENTRY_KIND_LABEL.REFUND })).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: clientName })).toContainText(DEPOSIT_STATUS_LABEL.CLOSED);
  expect(errors).toEqual([]);
});

test("the Owner offsets an advance against an unpaid invoice, then reverses the offset and the invoice owes it again", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  const clientName = `Deepa Retail ${run}`;
  const candidateName = `Deepa Selected ${run}`;
  const client = await makeClient(page, clientName);

  // A selected candidate of a client billed per selection, so there is an invoice to raise without a joining.
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string; number?: string };
  };
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Store manager ${run}`, openings: 1 });
  const candidate = await post("/candidates", { name: candidateName, phone: `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}` });
  // Adding to a job needs an Interested contact (T-2057).
  await post(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  const submission = await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await post(`/submissions/${submission.id}/move`, { stage: "SELECTED" });

  // The Owner sets the company's statutory values, raises the invoice and opens an advance for the client.
  await signInAs(page, "BOSS");
  const settings = await page.request.put(`${API_URL}/company-settings`, { data: { gstin: COMPANY_GSTIN, state: COMPANY_STATE, ...COMPANY_STATUTORY }, headers: WRITE_HEADERS });
  expect(settings.ok(), `company settings: ${await settings.text()}`).toBe(true);
  const invoice = await post("/invoices", { clientId: client.id, submissionIds: [submission.id] });
  const number = invoice.number ?? "";
  expect(number).toMatch(/^FA\/\d{2}-\d{2}\/\d{4,}$/);
  const owed = async () => ((await (await page.request.get(`${API_URL}/invoices/${invoice.id}`)).json()) as { outstandingPaise: number }).outstandingPaise;
  const total = await owed();
  expect(total).toBeGreaterThan(1_000_000);
  await post("/client-deposits", { clientId: client.id, kind: "ADVANCE", title: `Advance ${run}`, amountPaise: 3_000_000, receivedOn: today() });

  // Record an offset in the browser: the form lists this client's unpaid invoice with what it owes.
  const sheet = await openLedger(page, clientName, [rupees(3_000_000)]);
  await expect(sheet).toContainText(`Held now${rupees(3_000_000)}`);
  await sheet.getByRole("button", { name: "Record entry" }).click();
  const record = sheet.getByRole("form", { name: "Record entry" });
  await record.getByRole("combobox", { name: "What happened" }).click();
  await page.getByRole("option", { name: DEPOSIT_ENTRY_KIND_LABEL.OFFSET }).click();
  await expect(record.getByRole("button", { name: "Record", exact: true })).toBeDisabled();
  const pick = record.getByRole("button", { name: new RegExp(number) });
  await expect(pick).toContainText(`owes ${rupees(total)}`);
  await pick.click();
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await record.getByLabel(/^Amount/).fill("10000");
  await record.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByText("Entry recorded.")).toBeVisible();

  // The advance dropped, the ledger row names the invoice, and the invoice owes less by the offset.
  await expect(sheet).toContainText(`Held now${rupees(2_000_000)}`);
  const entries = sheet.getByRole("list", { name: "Ledger entries" });
  const offset = entries.getByRole("listitem").filter({ hasText: DEPOSIT_ENTRY_KIND_LABEL.OFFSET });
  await expect(offset).toContainText(`−${rupees(1_000_000)}`);
  await expect(offset).toContainText(number);
  await expect.poll(owed).toBe(total - 1_000_000);

  // Reversing the offset says the invoice owes it again, and it does.
  await offset.getByRole("button", { name: /^Reverse offset against invoice of/ }).click();
  const reverse = page.getByRole("dialog", { name: "Reverse this entry?" });
  await expect(reverse).toContainText(`${number} owes that amount again.`);
  await reverse.getByLabel(/^Reason/).fill(`Wrong invoice in run ${run}`);
  await reverse.getByRole("button", { name: "Reverse", exact: true }).click();
  await expect(page.getByText("Entry reversed.")).toBeVisible();
  await expect(sheet).toContainText(`Held now${rupees(3_000_000)}`);
  await expect(offset).toContainText("Reversed.");
  await expect.poll(owed).toBe(total);
  expect(errors).toEqual([]);
});

test("a Manager reads the deposits of their client but cannot add, record, reverse or close", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  const clientName = `Deepa Foods ${run}`;
  const client = await makeClient(page, clientName);
  await signInAs(page, "BOSS");
  await openDeposit(page, client.id, `Deposit ${run}`, 2_500_000, "SECURITY_DEPOSIT");

  await signInAs(page, "MANAGER");
  const sheet = await openLedger(page, clientName, [rupees(2_500_000)]);
  await expect(sheet).toContainText(`Held now${rupees(2_500_000)}`);
  await expect(sheet.getByRole("list", { name: "Ledger entries" }).getByRole("listitem")).toHaveCount(1);
  await expect(sheet.getByRole("button", { name: "Record entry" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Close deposit" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /^Reverse/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Add deposit" })).toHaveCount(0);
  expect(errors).toEqual([]);
});
