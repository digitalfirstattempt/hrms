import { CLIENT_BILLING_CYCLE_FIELD, CLIENT_SERVICE_TYPE_LABEL } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

test("a Manager adds a client through the form and finds it in the list", async ({ page }) => {
  const name = `Deepa Textiles ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  await page.goto("/clients");

  await page.getByRole("button", { name: "Add client" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add client" });
  await sheet.getByLabel("Client name").fill(name);
  await sheet.getByLabel("Billing city").fill("Pune");
  await sheet.getByRole("button", { name: "Add client" }).click();

  await expect(page.getByText(`${name} added.`)).toBeVisible();
  // The first save keeps the sheet open on the new client (T-2347).
  const editSheet = page.getByRole("dialog", { name: "Edit client" });
  await editSheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(editSheet).toBeHidden();

  await page.getByRole("textbox", { name: "Search clients" }).fill(name);
  await page.getByRole("textbox", { name: "Search clients" }).press("Enter");
  await expect(page).toHaveURL(/[?&]q=/);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Pune");
  await expect(row.locator(".font-mono")).toHaveText(/^CLI-\d{4,}$/);
});

test("a client's sheet shows who changed its manager and status (T-208)", async ({ page }) => {
  const name = `Deepa Textiles ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  const created = await page.request.post(`${API_URL}/clients`, { data: { name }, headers: WRITE_HEADERS });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = (await created.json()) as { id: string };
  // A new client starts On hold until approved (D-2171), so the status change is to Inactive (CLOSED, D-22344).
  const edited = await page.request.patch(`${API_URL}/clients/${id}`, { data: { status: "CLOSED" }, headers: WRITE_HEADERS });
  expect(edited.ok(), await edited.text()).toBe(true);

  await page.goto("/clients");
  await page.getByRole("textbox", { name: "Search clients" }).fill(name);
  await page.getByRole("textbox", { name: "Search clients" }).press("Enter");
  await page.getByRole("button", { name: new RegExp(name) }).click();

  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByText("Client added")).toBeVisible();
  await expect(history.getByText("Inactive")).toBeVisible();
});

test("a Manager raises an escalation on a client, sees it open above the list, and resolves it with a note (T-784)", async ({ page }) => {
  const name = `Deepa Textiles ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  const created = await page.request.post(`${API_URL}/clients`, { data: { name }, headers: WRITE_HEADERS });
  expect(created.ok(), await created.text()).toBe(true);

  await page.goto("/clients");
  await page.getByRole("textbox", { name: "Search clients" }).fill(name);
  await page.getByRole("textbox", { name: "Search clients" }).press("Enter");
  await page.getByRole("button", { name: new RegExp(name) }).click();

  const escalations = page.getByRole("region", { name: "Escalations" });
  await escalations.getByRole("button", { name: "Raise escalation" }).click();
  await escalations.getByLabel("What needs attention").fill("Two joiners did not report.");
  await escalations.getByRole("button", { name: "Raise escalation" }).last().click();
  await expect(page.getByText("Escalation raised.")).toBeVisible();
  await expect(escalations.getByText("Two joiners did not report.")).toBeVisible();
  await expect(escalations.getByText("Open", { exact: true })).toBeVisible();

  await escalations.getByRole("button", { name: "Resolve" }).click();
  await escalations.getByLabel("Resolution note").fill("Replacements start on Monday.");
  await escalations.getByRole("button", { name: "Resolve" }).last().click();
  await expect(page.getByText("Escalation resolved.")).toBeVisible();
  await expect(escalations.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(escalations.getByText("Replacements start on Monday.")).toBeVisible();
});

test("a Team Lead never asks for escalations (T-784)", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("escalations")) asked.push(request.url());
  });
  await signInAs(page, "TL");
  await page.goto("/clients");
  await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
});

test("a Manager adds a recruitment client through the tabs, then a contact in Contact & HR, and edits it (T-2347)", async ({ page }) => {
  const errors = consoleErrors(page);
  const name = `Deepa Textiles ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  await page.goto("/clients");

  await page.getByRole("button", { name: "Add client" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add client" });
  await expect(sheet.getByRole("tab", { name: "Contact & HR" })).toBeDisabled();
  await sheet.getByLabel("Client name").fill(name);
  await sheet.getByRole("tab", { name: "Recruitment commercials" }).click();
  await sheet.getByLabel("Fee (₹)").fill("25000");
  await sheet.getByLabel("Payment days").fill("45");
  await expect(sheet.getByText(/The Owner sets the commercial terms/)).toBeVisible();
  await sheet.getByRole("tab", { name: "Replacement policy" }).click();
  await sheet.getByLabel("Replacement deadline days").fill("30");
  await sheet.getByLabel("Replacement conditions").fill("One free replacement within the period.");
  await sheet.getByRole("button", { name: "Add client" }).click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();

  const edit = page.getByRole("dialog", { name: "Edit client" });
  await edit.getByRole("tab", { name: "Contact & HR" }).click();
  await edit.getByRole("button", { name: "Add contact" }).click();
  await edit.getByLabel(/^Name/).fill("Deepa HR");
  await edit.getByRole("button", { name: "Add contact" }).last().click();
  await expect(page.getByText("Deepa HR added.")).toBeVisible();
  await expect(edit.getByText("Deepa HR", { exact: true })).toBeVisible();

  // Edit: the stored replacement terms come back in their tab, the status offers no Active before approval.
  await edit.getByRole("tab", { name: "Replacement policy" }).click();
  await expect(edit.getByLabel("Replacement deadline days")).toHaveValue("30");
  await edit.getByRole("tab", { name: "Approval & status" }).click();
  await edit.getByRole("combobox", { name: "Status" }).click();
  await expect(page.getByRole("option", { name: "Active" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(`${name} updated.`)).toBeVisible();

  const listed = (await (await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(name)}`)).json()) as {
    items: { replacementDeadlineDays: number | null; creditDays: number | null; replacementConditions: string | null }[];
  };
  expect(listed.items[0]).toMatchObject({ replacementDeadlineDays: 30, creditDays: 45, replacementConditions: "One free replacement within the period." });
  expect(errors).toEqual([]);
});

test("a payroll staffing client gets only the payroll tabs, at 375px without a sideways scroll, and edits (T-2347)", async ({ page }) => {
  const errors = consoleErrors(page);
  const name = `Deepa Staffing ${Date.now().toString(36)}`;
  await page.setViewportSize({ width: 375, height: 812 });
  await signInAs(page, "MANAGER");
  await page.goto("/clients");

  await page.getByRole("button", { name: "Add client" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add client" });
  await sheet.getByLabel("Client name").fill(name);
  await sheet.getByRole("combobox", { name: "Client type" }).click();
  // A Manager cannot read the Owner-only setting, so a new client never offers Both services (T-2347a, D-22347a).
  await expect(page.getByRole("option", { name: CLIENT_SERVICE_TYPE_LABEL.BOTH })).toHaveCount(0);
  await page.getByRole("option", { name: "Payroll Staffing" }).click();
  await expect(sheet.getByRole("tab", { name: "Payroll commercials" })).toBeVisible();
  await expect(sheet.getByRole("tab", { name: "Recruitment commercials" })).toHaveCount(0);
  await expect(sheet.getByRole("tab", { name: "Replacement policy" })).toHaveCount(0);
  await sheet.getByRole("tab", { name: "Billing & payment terms" }).click();
  await expect(sheet.getByRole("combobox", { name: CLIENT_BILLING_CYCLE_FIELD.label })).toBeVisible();
  await sheet.getByLabel("Payment days").fill("30");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await sheet.getByRole("button", { name: "Add client" }).click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();

  const edit = page.getByRole("dialog", { name: "Edit client" });
  await edit.getByRole("tab", { name: "Billing & payment terms" }).click();
  await expect(edit.getByLabel("Payment days")).toHaveValue("30");
  await edit.getByLabel("Payment days").fill("60");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(`${name} updated.`)).toBeVisible();
  const listed = (await (await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(name)}`)).json()) as {
    items: { serviceType: string; creditDays: number | null }[];
  };
  expect(listed.items[0]).toMatchObject({ serviceType: "PAYROLL_STAFFING", creditDays: 60 });
  expect(errors).toEqual([]);
});
