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
  await sheet.getByLabel("City").fill("Pune");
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
  const edited = await page.request.patch(`${API_URL}/clients/${id}`, { data: { status: "ON_HOLD" }, headers: WRITE_HEADERS });
  expect(edited.ok(), await edited.text()).toBe(true);

  await page.goto("/clients");
  await page.getByRole("textbox", { name: "Search clients" }).fill(name);
  await page.getByRole("textbox", { name: "Search clients" }).press("Enter");
  await page.getByRole("button", { name: new RegExp(name) }).click();

  const history = page.getByRole("region", { name: "History" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByText("Client added")).toBeVisible();
  await expect(history.getByText("On hold")).toBeVisible();
});
