import { ATTENDANCE_IMPORT_ROLES, ROLES, ROLE_LABEL } from "@fa/shared";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { signInAs, userFor } from "./users";

// Attendance > Import attendance (T-2301, NEW-087): the Owner and Managers choose a CSV, see a preview, import it and read the rows
// that were left out with their line and reason. Every other role has no button.

/** A past day unique to this run (the API leaves a day that already has attendance alone). */
function uniqueDay(): string {
  const offset = Math.floor(Math.random() * 9000);
  return new Date(Date.UTC(2000, 0, 1) + offset * 86_400_000).toISOString().slice(0, 10);
}

async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}

async function openSheet(page: Page) {
  await page.goto("/attendance");
  // Retried: a click before the page hydrates does nothing.
  const sheet = page.getByRole("dialog", { name: "Import attendance from CSV" });
  await expect(async () => {
    await page.getByRole("button", { name: "Import attendance" }).click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return sheet;
}

async function choose(page: Page, csv: string) {
  await page.locator("input[type=file]").setInputFiles({ name: "attendance.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
}

for (const role of ROLES) {
  const allowed = (ATTENDANCE_IMPORT_ROLES as readonly string[]).includes(role);
  test(`${ROLE_LABEL[role]} ${allowed ? "sees" : "does not see"} Import attendance`, async ({ page }) => {
    await signInAs(page, role);
    await page.goto("/attendance");
    await expect(page.getByRole("button", { name: "Ask for leave" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Import attendance" })).toHaveCount(allowed ? 1 : 0);
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`the Owner imports a file with a good and a bad row, then the same file again, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await page.addInitScript((value) => window.localStorage.setItem("theme", value), theme);
      await page.setViewportSize(size);
      await signInAs(page, "BOSS");
      const person = userFor("RECRUITER").email;
      const day = uniqueDay();
      const csv = `email,date,check_in,check_out\n${person},${day},09:30,18:00\n${person},not-a-date,09:30,18:00\n`;

      const sheet = await openSheet(page);
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);

      // A file with no check_in column is stopped in the browser, before it is sent.
      await choose(page, "email,date\na@example.com,2026-01-01\n");
      await expect(sheet.getByRole("alert").filter({ hasText: "Add the missing column: check_in." })).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Import attendance" })).toBeDisabled();

      await choose(page, csv);
      const preview = sheet.getByRole("region", { name: "File preview" });
      await expect(preview).toContainText("2 rows found");
      await expect(preview).toContainText(person);
      await expectNoSideScroll(page);

      await sheet.getByRole("button", { name: "Import attendance" }).click();
      const result = sheet.getByRole("region", { name: "Import result" });
      await expect(result).toContainText("1 day added, 1 not imported.");
      const bad = result.getByRole("row").filter({ hasText: "Enter the date as YYYY-MM-DD." });
      await expect(bad).toContainText("3");
      await expect(bad).toContainText(person);
      await expect(result.getByRole("button", { name: "Download error report" })).toBeVisible();
      await expectNoSideScroll(page);

      // The same file again: nothing is added and the good row is refused as a taken day.
      await choose(page, csv);
      await sheet.getByRole("button", { name: "Import attendance" }).click();
      await expect(result).toContainText("0 days added, 2 not imported.");
      await expect(result.getByRole("row").filter({ hasText: "This person already has attendance for that day." })).toContainText("2");
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });
  }
}

// T-2319, D-22319: "Check rows" lists the refused rows without saving anything; Import then gives the same list.
test("Check rows shows the row errors and saves nothing, then Import shows the same errors", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  const person = userFor("RECRUITER").email;
  const day = uniqueDay();
  const csv = `email,date,check_in,check_out\n${person},${day},09:30,18:00\n${person},not-a-date,09:30,18:00\n`;

  const sheet = await openSheet(page);
  await choose(page, csv);
  await sheet.getByRole("button", { name: "Check rows" }).click();
  const result = sheet.getByRole("region", { name: "Import result" });
  await expect(result).toContainText("nothing was saved");
  await expect(result).toContainText("1 day would be added, 1 would not be imported.");
  const bad = result.getByRole("row").filter({ hasText: "Enter the date as YYYY-MM-DD." });
  await expect(bad).toContainText("3");
  await expect(bad).toContainText(person);

  // Nothing was written: the real import still adds the good row and lists the same bad one.
  await sheet.getByRole("button", { name: "Import attendance" }).click();
  await expect(result).toContainText("1 day added, 1 not imported.");
  await expect(result.getByRole("row").filter({ hasText: "Enter the date as YYYY-MM-DD." })).toContainText("3");
  expect(errors).toEqual([]);
});
