import { readFile } from "node:fs/promises";
import { INVOICE_STANDING_LABEL, PAYMENT_METHOD_LABEL } from "@fa/shared";
import { expect, test, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** First Attempt's own GSTIN and state: the same values every run, so specs running in parallel never fight over them. */
const COMPANY_GSTIN = "27AAPFU0939F1ZV";
const COMPANY_STATE = "Maharashtra";
/** The client's GSTIN: state code 27 like ours, so the tax splits into CGST + SGST. */
const CLIENT_GSTIN = "27BBBBB1111B1Z5";

/**
 * The statutory values an invoice prints and a raise needs (T-518, D-098), fake and the same every run like the GSTIN, so specs
 * running in parallel never fight over the one company row. The Owner writes them through the API; the GSTIN and state are set
 * in the browser by the first test.
 */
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

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

/** Paise as the screen shows them (Indian grouping, no decimals for whole rupees): 4248000 -> "₹42,480". */
const rupees = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", trailingZeroDisplay: "stripIfInteger" }).format(paise / 100);

/** Signed in as the Owner, gives the company row its GSTIN, state and statutory values, so a raise is not refused for a missing one. */
async function setCompanyDetails(page: Page) {
  const response = await page.request.put(`${API_URL}/company-settings`, {
    data: { gstin: COMPANY_GSTIN, state: COMPANY_STATE, ...COMPANY_STATUTORY },
    headers: WRITE_HEADERS,
  });
  expect(response.ok(), `company settings: ${await response.text()}`).toBe(true);
}

/** The agreed fee, the 18% GST on it (CGST = SGST) and the total, all in integer paise. */
const FEE = 3_600_000;
/** The shipped GST rate (`invoices.gstRatePercent` default); the e2e owner never changes it. */
const GST_RATE_PERCENT = 18;
const HALF_TAX = (FEE * GST_RATE_PERCENT) / 200;
const TOTAL = FEE + 2 * HALF_TAX;
/** A part payment: cash received plus TDS the client withheld. */
const CASH = 2_000_000;
const TDS = 360_000;
const OUTSTANDING = TOTAL - CASH - TDS;

test("the Owner sets the company GST, raises an invoice, records a part payment with TDS, then reverses it", async ({ page }) => {
  const run = Date.now().toString(36);
  const clientName = `Deepa Textiles ${run}`;
  const candidateName = `Deepa Candidate ${run}`;
  const reference = `UTR${run}`.toUpperCase();

  // A client the Manager runs, with a fixed fee and no billing days, and a candidate who has joined: set up
  // through the API as the app would, because the invoice is what the spec drives in the browser.
  await signInAs(page, "MANAGER");
  const send = async (method: "post" | "get", path: string, data?: object) => {
    const response = method === "post" ? await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS }) : await page.request.get(`${API_URL}${path}`);
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = await send("get", "/auth/me");
  const client = await send("post", "/clients", { name: clientName, managerId: me.id, gstin: CLIENT_GSTIN, address: "7 Client Lane, Pune, Maharashtra 411002", feePaise: FEE, billingDays: 0, feeModel: "PER_JOINING" });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Telecaller ${run}`, openings: 1 });
  const candidate = await send("post", "/candidates", { name: candidateName, phone: randomPhone() });
  // A submission needs an Interested contact first (D-2241).
  await send("post", `/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  const submission = await send("post", "/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await send("post", `/submissions/${submission.id}/move`, { stage: "SELECTED" });
  const joiningDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  await send("post", "/joinings", { submissionId: submission.id, joiningDate });
  await send("post", `/submissions/${submission.id}/move`, { stage: "JOINED" });

  // The Owner sets First Attempt's GSTIN and state.
  await signInAs(page, "BOSS");
  await setCompanyDetails(page);
  await page.goto("/invoices");
  const settings = page.getByRole("dialog", { name: "Company GST details" });
  // Retried: before the page hydrates the button opens nothing.
  await expect(async () => {
    await page.getByRole("button", { name: "Company GST" }).click();
    await expect(settings).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await settings.getByLabel("GSTIN").fill(COMPANY_GSTIN);
  await settings.getByLabel("State").fill(COMPANY_STATE);
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Company GST details saved.")).toBeVisible();
  await expect(settings).toBeHidden();

  // Raise an invoice from the joined candidate: the sheet adds up the fee, the API adds the tax.
  await page.getByRole("button", { name: "Raise invoice" }).click();
  const raise = page.getByRole("dialog", { name: "Raise invoice" });
  await raise.getByRole("searchbox", { name: "Search candidates to bill" }).fill(candidateName);
  await raise.getByRole("checkbox", { name: new RegExp(candidateName) }).check();
  await expect(raise).toContainText(`1 candidate chosen · subtotal${rupees(FEE)}`);
  await raise.getByRole("button", { name: "Raise invoice" }).click();
  await expect(page.getByText(new RegExp(`FA/\\d{2}-\\d{2}/\\d{4,} raised for ${clientName}\\.`))).toBeVisible();

  // The invoice opens with its GST split: the same state, so CGST and SGST and no IGST, and the total is fee plus tax.
  const invoice = page.getByRole("dialog", { name: clientName });
  const amounts = invoice.getByRole("region", { name: "Amounts" });
  await expect(amounts).toContainText(`Subtotal${rupees(FEE)}`);
  await expect(amounts).toContainText(`CGST ${GST_RATE_PERCENT / 2}%${rupees(HALF_TAX)}`);
  await expect(amounts).toContainText(`SGST ${GST_RATE_PERCENT / 2}%${rupees(HALF_TAX)}`);
  await expect(amounts).not.toContainText("IGST");
  await expect(amounts).toContainText(`Total${rupees(TOTAL)}`);
  await expect(amounts).toContainText(`Outstanding${rupees(TOTAL)}`);
  await expect(invoice).toContainText(CLIENT_GSTIN);
  await expect(invoice).toContainText(COMPANY_GSTIN);
  await expect(invoice).toContainText(INVOICE_STANDING_LABEL.OPEN);
  const code = (await invoice.locator("p.font-mono").first().textContent())?.trim() ?? "";
  expect(code).toMatch(/^FA\/\d{2}-\d{2}\/\d{4,}$/);

  // The PDF downloads as a tax invoice with both GSTINs and the same total (T-510).
  const [download] = await Promise.all([page.waitForEvent("download"), invoice.getByRole("button", { name: "Download PDF" }).click()]);
  expect(download.suggestedFilename()).toBe(`invoice-${code.replaceAll("/", "-")}.pdf`);
  const pdf = (await readFile(await download.path())).toString("latin1");
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf).toContain("(TAX INVOICE)");
  expect(pdf).toContain(`(GSTIN ${COMPANY_GSTIN})`);
  expect(pdf).toContain(`(GSTIN ${CLIENT_GSTIN})`);
  expect(pdf).toContain(`(INR ${(TOTAL / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })})`);

  // Emailing it needs the client's primary contact: this client has none, so the API names the client in a toast (T-511).
  await invoice.getByRole("button", { name: "Send by email" }).click();
  await page.getByRole("dialog", { name: `Email invoice ${code}?` }).getByRole("button", { name: "Send email" }).click();
  await expect(page.getByText(`${clientName} has no primary contact with a valid email address.`)).toBeVisible();

  // Record a part payment with TDS from the invoice: the form opens on this invoice with the balance as the amount.
  await invoice.getByRole("link", { name: "Record payment" }).click();
  await expect(page).toHaveURL(/\/payments\?record=/);
  const record = page.getByRole("dialog", { name: "Record payment" });
  await expect(record).toContainText(clientName);
  await expect(record).toContainText(`${rupees(TOTAL)} outstanding`);
  await record.getByLabel("Amount received (₹)").fill(String(CASH / 100));
  await record.getByLabel("TDS withheld (₹)").fill(String(TDS / 100));
  await record.getByLabel("Reference").fill(reference);
  await record.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText(`${rupees(CASH)} recorded. ${rupees(OUTSTANDING)} still due on ${code}.`)).toBeVisible();
  await expect(record).toBeHidden();

  // The Payments list shows the cash and the TDS apart, and the Outstanding tab the lower balance.
  const search = async (label: string, text: string) => {
    const box = page.getByRole("textbox", { name: label });
    // Retried: a search sent before the page hydrates does nothing.
    await expect(async () => {
      await box.fill(text);
      await box.press("Enter");
      await expect(page).toHaveURL(/[?&]q=/, { timeout: 1_000 });
    }).toPass();
  };
  await page.goto("/payments");
  await search("Search payments", reference);
  const paymentRow = page.getByRole("row").filter({ hasText: reference });
  await expect(paymentRow).toHaveCount(1);
  await expect(paymentRow).toContainText(clientName);
  await expect(paymentRow).toContainText(PAYMENT_METHOD_LABEL.BANK_TRANSFER);
  await expect(paymentRow).toContainText(rupees(CASH));
  await expect(paymentRow).toContainText(rupees(TDS));

  await page.getByRole("tab", { name: "Outstanding" }).click();
  await search("Search outstanding invoices", clientName);
  const owingRow = page.getByRole("row").filter({ hasText: code });
  await expect(owingRow).toHaveCount(1);
  await expect(owingRow).toContainText(INVOICE_STANDING_LABEL.PART_PAID);
  await expect(owingRow).toContainText(`${rupees(CASH + TDS)}${rupees(OUTSTANDING)}`);

  // The invoice list agrees.
  await page.goto("/invoices");
  await search("Search invoices", clientName);
  const invoiceRow = page.getByRole("row").filter({ hasText: code });
  await expect(invoiceRow).toHaveCount(1);
  await expect(invoiceRow).toContainText(`${rupees(TOTAL)}${rupees(OUTSTANDING)}`);
  await expect(invoiceRow).toContainText(INVOICE_STANDING_LABEL.PART_PAID);

  // Reverse the payment with a reason: the invoice owes everything again.
  await page.goto("/payments");
  await search("Search payments", reference);
  await page.getByRole("button", { name: new RegExp(`^Reverse payment PMT-\\d{4,} from ${clientName}`) }).click();
  const reverse = page.getByRole("dialog", { name: /^Reverse payment PMT-\d{4,}\?/ });
  await reverse.getByLabel("Reason").fill(`Bounced cheque in run ${run}`);
  await reverse.getByRole("button", { name: "Reverse payment" }).click();
  await expect(page.getByText(new RegExp(`PMT-\\d{4,} reversed\\. ${code} owes it again; the cash is unallocated on RCT-\\d{4,}\\.`))).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: reference })).toHaveCount(0);

  await page.goto("/invoices");
  await search("Search invoices", clientName);
  const afterReverse = page.getByRole("row").filter({ hasText: code });
  await expect(afterReverse).toContainText(`${rupees(TOTAL)}${rupees(TOTAL)}`);
  await expect(afterReverse).toContainText(INVOICE_STANDING_LABEL.OPEN);
  await afterReverse.getByRole("button", { name: new RegExp(clientName) }).click();
  const reopened = page.getByRole("dialog", { name: clientName });
  await expect(reopened.getByRole("region", { name: "Amounts" })).toContainText(`Outstanding${rupees(TOTAL)}`);
  await expect(reopened).toContainText(`Reversed: Bounced cheque in run ${run}`);
});

// T-513 (D-052): a client billed per selection is invoiced once the candidate is selected, with no joining.
test("a selected candidate of a client billed per selection is invoiced once, before they join", async ({ page }) => {
  const run = Date.now().toString(36);
  const clientName = `Deepa Retail ${run}`;
  const candidateName = `Deepa Selected ${run}`;

  await signInAs(page, "MANAGER");
  const send = async (method: "post" | "get", path: string, data?: object) => {
    const response = method === "post" ? await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS }) : await page.request.get(`${API_URL}${path}`);
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = await send("get", "/auth/me");
  const client = await send("post", "/clients", { name: clientName, managerId: me.id, gstin: CLIENT_GSTIN, address: "7 Client Lane, Pune, Maharashtra 411002", feePaise: FEE, billingDays: 0, feeModel: "PER_SELECTION" });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Store manager ${run}`, openings: 1 });
  const candidate = await send("post", "/candidates", { name: candidateName, phone: randomPhone() });
  // A submission needs an Interested contact first (D-2241).
  await send("post", `/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  const submission = await send("post", "/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await send("post", `/submissions/${submission.id}/move`, { stage: "SELECTED" });

  await signInAs(page, "BOSS");
  await setCompanyDetails(page);
  await page.goto("/invoices");
  const raise = page.getByRole("dialog", { name: "Raise invoice" });
  const pick = raise.getByRole("checkbox", { name: new RegExp(candidateName) });
  // Retried: before the page hydrates the button opens nothing, and a search typed then is not sent.
  await expect(async () => {
    if (!(await raise.isVisible())) await page.getByRole("button", { name: "Raise invoice" }).click({ timeout: 2_000 });
    await raise.getByRole("searchbox", { name: "Search candidates to bill" }).fill(candidateName, { timeout: 1_000 });
    await expect(pick).toBeVisible({ timeout: 3_000 });
  }).toPass();
  await expect(raise).toContainText("Selected");
  await pick.check();
  await expect(raise).toContainText(`1 candidate chosen · subtotal${rupees(FEE)}`);
  await raise.getByRole("button", { name: "Raise invoice" }).click();
  await expect(page.getByText(new RegExp(`FA/\\d{2}-\\d{2}/\\d{4,} raised for ${clientName}\\.`))).toBeVisible();

  // The invoice bills the selection: the same fee and GST, and the line says "selected".
  const invoice = page.getByRole("dialog", { name: clientName });
  await expect(invoice.getByRole("region", { name: "Amounts" })).toContainText(`Total${rupees(TOTAL)}`);
  await expect(invoice).toContainText(candidateName);
  await expect(invoice).toContainText(`Store manager ${run} · selected`);
  await page.keyboard.press("Escape");

  // Once on a live invoice the candidate is no longer ready to invoice.
  await page.getByRole("button", { name: "Raise invoice" }).click();
  const again = page.getByRole("dialog", { name: "Raise invoice" });
  await again.getByRole("searchbox", { name: "Search candidates to bill" }).fill(candidateName);
  await expect(again.getByRole("checkbox", { name: new RegExp(candidateName) })).toHaveCount(0);
});
