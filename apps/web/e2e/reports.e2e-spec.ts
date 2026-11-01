import { readFile } from "node:fs/promises";
import { BUILDER_TAB_LABEL, RECRUITER_COMPARE_LABEL, REPORT_LABEL, ROLE_LABEL, ROLES, canOpenReport, canUseReportBuilder, reportsForRole } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

// Each role opens only the reports its role allows, and the Export CSV file starts with the same column
// labels as the table on screen. The numbers themselves are compared cell for cell in the API e2e suite
// (`apps/api/test/reports.e2e-spec.ts`), where the data is this spec's own.
for (const role of ROLES) {
  test(`reports for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await signInAs(page, role);
    await page.goto("/reports");

    const kinds = reportsForRole(role);
    if (role === "RECRUITER") {
      await expect(page.getByText("No access", { exact: true })).toBeVisible();
    } else if (kinds.length === 0) {
      await expect(page.getByText("No reports for your role yet")).toBeVisible();
    } else {
      await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
      const labels = kinds.map((kind) => REPORT_LABEL[kind]);
      const tabs = [...labels, ...(canOpenReport(role, "RECRUITER") ? [RECRUITER_COMPARE_LABEL] : []), ...(canUseReportBuilder(role) ? [BUILDER_TAB_LABEL] : [])];
      await expect(page.getByRole("tab")).toHaveText(tabs);
      await expect(page.getByRole("tab", { selected: true })).toHaveText(REPORT_LABEL[kinds[0]]);

      // The table (or its empty state) has loaded before the export is asked for. The range is this month, so on the
      // first days of a month, or in a fresh database, a report can be empty: then there is nothing to export.
      const total = page.getByRole("row").filter({ hasText: /^Total/ });
      const empty = page.getByRole("heading", { name: "Nothing to report yet" });
      await expect(total.or(empty)).toBeVisible();
      if (await empty.isVisible()) {
        await expect(page.getByRole("button", { name: "Export CSV" })).toBeDisabled();
        expect(errors).toEqual([]);
        return;
      }
      const columns = (await page.getByRole("columnheader").allTextContents()).map((label) => label.trim().toLowerCase());

      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export CSV" }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/^[a-z-]+-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
      const csv = await readFile(await file.path(), "utf8");
      const header = csv.replace(/^﻿/, "").split("\r\n")[0].split(",");
      expect(header.map((label) => label.toLowerCase())).toEqual(columns);
    }
    expect(errors).toEqual([]);
  });
}

// The Compare tab (T-772): it opens from the tab row, asks for two to five recruiters, and the picker counts the ones ticked.
// The numbers are compared with the Recruiter report in `apps/api/test/reports-compare.e2e-spec.ts`.
test("compare recruiters tab", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await signInAs(page, "BOSS");
  await page.goto("/reports");
  await page.getByRole("tab", { name: RECRUITER_COMPARE_LABEL }).click();
  await expect(page).toHaveURL(/report=compare/);
  await expect(page.getByText("Pick recruiters to compare")).toBeVisible();
  await expect(page.getByText("0 of 5 chosen")).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);

  await page.getByRole("checkbox").first().check();
  await expect(page.getByText("1 of 5 chosen")).toBeVisible();
  await expect(page.getByText("Pick recruiters to compare")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the Compare tab is not offered to Accounts", async ({ page }) => {
  await signInAs(page, "ACCOUNTS");
  await page.goto("/reports");
  await expect(page.getByRole("tab", { name: RECRUITER_COMPARE_LABEL })).toHaveCount(0);
});
