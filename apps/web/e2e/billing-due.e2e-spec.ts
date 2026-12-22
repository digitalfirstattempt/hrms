import { expect, test } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

/** Paise as the screen shows them (Indian grouping, no decimals for whole rupees): 3600000 -> "₹36,000". */
const rupees = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", trailingZeroDisplay: "stripIfInteger" }).format(paise / 100);

/** A `YYYY-MM-DD` business date as the screen shows it ("9 Oct 2026"), like `formatBusinessDate`. */
const businessDate = (value: string) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

const FEE = 3_600_000;

type DueRow = { joiningId: string; submissionId: string; expected: { amountPaise: number | null; dueOn: string; daysToDue: number; replacementEndsOn: string | null } };

// T-1807 (gap from T-1736, D-1737): the billing-due list shows each placement's expected invoice (amount and basis), the
// payment due day and the replacement end, and its Create invoice link opens the Raise sheet with that placement ticked.
test("billing due shows the expected invoice, payment due and replacement columns, and Create invoice ticks the placement", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36);
  const clientName = `Deepa Textiles ${run}`;
  const candidateName = `Deepa Candidate ${run}`;

  // A client the Manager runs (flat fee, no billing days, 15 credit days), a job with a 90-day replacement period and a
  // candidate who joined 5 days ago: matured, so the row is Due and offers Create invoice.
  await signInAs(page, "MANAGER");
  const send = async (method: "post" | "get", path: string, data?: object) => {
    const response = method === "post" ? await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS }) : await page.request.get(`${API_URL}${path}`);
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = await send("get", "/auth/me");
  const client = await send("post", "/clients", {
    name: clientName,
    managerId: me.id,
    gstin: "27BBBBB1111B1Z5",
    address: "7 Client Lane, Pune, Maharashtra 411002",
    feePaise: FEE,
    billingDays: 0,
    creditDays: 15,
    feeModel: "PER_JOINING",
  });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Telecaller ${run}`, openings: 1, replacementDays: 90 });
  const candidate = await send("post", "/candidates", { name: candidateName, phone: randomPhone() });
  // A submission needs an Interested contact first (D-2241).
  await send("post", `/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  const submission = await send("post", "/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await send("post", `/submissions/${submission.id}/move`, { stage: "SELECTED" });
  const joiningDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  await send("post", "/joinings", { submissionId: submission.id, joiningDate });
  await send("post", `/submissions/${submission.id}/move`, { stage: "JOINED" });

  // The Owner (who may raise invoices) reads the row through the API, then the page must show the same values.
  await signInAs(page, "BOSS");
  const due = (await (await page.request.get(`${API_URL}/invoices/billing-due`, { params: { q: candidateName } })).json()) as { items: DueRow[] };
  expect(due.items).toHaveLength(1);
  const row = due.items[0]!;
  expect(row.expected.amountPaise).toBe(FEE);
  expect(row.expected.replacementEndsOn).not.toBeNull();
  // Maturity (the joining day, no billing days) plus 15 credit days. The API counts India days, so near midnight UTC the
  // joining day sent above may be one India day further back: 9 or 10 days to go.
  expect([9, 10]).toContain(row.expected.daysToDue);

  await page.goto(`/invoices/billing-due?q=${encodeURIComponent(candidateName)}`);
  const table = page.getByRole("table");
  for (const column of ["Expected invoice", "Payment due", "Replacement until"]) {
    await expect(table.getByRole("columnheader", { name: column })).toBeVisible();
  }
  const line = table.getByRole("row").filter({ hasText: candidateName });
  // Expected invoice: the amount and its basis (the client's fee: the JD has no fee of its own).
  await expect(line.getByRole("cell").filter({ hasText: rupees(FEE) }).filter({ hasText: "Client fee" })).toBeVisible();
  // Payment due: the API's day and how far off it is.
  await expect(line.getByRole("cell").filter({ hasText: businessDate(row.expected.dueOn) }).filter({ hasText: `in ${row.expected.daysToDue} days` })).toBeVisible();
  // Replacement until: the joining day plus the JD's 90 days, still open.
  await expect(line.getByRole("cell").filter({ hasText: businessDate(row.expected.replacementEndsOn!) }).filter({ hasText: "Open" })).toBeVisible();

  // Create invoice opens Invoices with the Raise sheet on and this placement ticked.
  await line.getByRole("link", { name: `Create invoice for ${candidateName}` }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices\\?.*billSubmission=${row.submissionId}`));
  const raise = page.getByRole("dialog", { name: "Raise invoice" });
  await expect(raise).toBeVisible();
  await expect(raise.getByRole("checkbox", { name: new RegExp(candidateName) })).toBeChecked();
  await expect(raise).toContainText(`1 candidate chosen · subtotal${rupees(FEE)}`);
  expect(errors).toEqual([]);
});
