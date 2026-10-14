import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

test("a Manager adds a vendor through the form and finds it in the list", async ({ page }) => {
  const name = `Deepa Staffing ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  await page.goto("/vendors");

  await page.getByRole("button", { name: "Add vendor" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add vendor" });
  await sheet.getByLabel("Agency name").fill(name);
  await sheet.getByLabel("City").fill("Pune");
  await sheet.getByLabel("Contact person").fill("Deepa");
  await sheet.getByLabel("Phone").fill("+91 98765 43210");
  await sheet.getByRole("button", { name: "Add vendor" }).click();

  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await expect(sheet).toBeHidden();

  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: "Search vendors" }).fill(name);
  await page.getByRole("textbox", { name: "Search vendors" }).press("Enter");
  await expect(page).toHaveURL(/[?&]q=/);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Pune");
  await expect(row).toContainText("9876543210");
  await expect(row.locator(".font-mono")).toHaveText(/^VEN-\d{4,}$/);
});

test("Accounts reads vendors but sees no add button", async ({ page }) => {
  await signInAs(page, "ACCOUNTS");
  await page.goto("/vendors");
  await expect(page.getByRole("heading", { name: "Vendors" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add vendor" })).toHaveCount(0);
});
