import { expect, test } from "@playwright/test";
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
