import { expect, test } from "@playwright/test";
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
  await expect(sheet).toBeHidden();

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
