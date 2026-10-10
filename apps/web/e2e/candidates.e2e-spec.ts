import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

test("a Recruiter adds an interested candidate through the form and finds them by search", async ({ page }) => {
  const run = Date.now().toString(36);
  const name = `Deepa Sharma ${run}`;
  // A valid Indian mobile number that no other run uses: 6-9 then nine digits.
  const phone = `9${String(Date.now()).slice(-9)}`;
  await signInAs(page, "RECRUITER");
  await page.goto("/candidates");

  await page.getByRole("button", { name: "Add candidate" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add candidate" });
  await sheet.getByLabel("Full name").fill(name);
  await sheet.getByLabel("Mobile number").fill(phone);
  await sheet.getByLabel("Current location").fill("Pune");
  await sheet.getByRole("button", { name: "Add candidate" }).click();

  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await expect(sheet).toBeHidden();

  await page.getByRole("textbox", { name: "Search candidates" }).fill(name);
  await page.getByRole("textbox", { name: "Search candidates" }).press("Enter");
  await expect(page).toHaveURL(/[?&]q=/);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Pune");
  await expect(row.locator(".font-mono")).toHaveText(/^CAND-\d{4,}$/);
});
