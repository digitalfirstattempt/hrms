import { readFile } from "node:fs/promises";
import { BUILDER_TAB_LABEL, DROPOUTS_TAB_LABEL, RECRUITER_COMPARE_LABEL, WORKLOAD_TAB_LABEL, REPORT_LABEL, ROLE_LABEL, ROLES, SCHEDULES_TAB_LABEL, canManageSchedules, canOpenReport, canUseReportBuilder, reportsForRole } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { consoleErrors, handled } from "./console";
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
      const tabs = [...labels, ...(canOpenReport(role, "RECRUITER") ? [RECRUITER_COMPARE_LABEL, WORKLOAD_TAB_LABEL, DROPOUTS_TAB_LABEL] : []), ...(canUseReportBuilder(role) ? [BUILDER_TAB_LABEL] : []), ...(canManageSchedules(role) ? [SCHEDULES_TAB_LABEL] : [])];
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

// The Schedules tab (T-811, F-075): save a schedule, pause and resume it, delete it. Sending is the API's timer and is
// covered in `apps/api/test/scheduled-reports.e2e-spec.ts` with a fake clock and mail relay; nothing is sent here.
test("schedules tab: add, pause, resume and delete", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "MANAGER");
  await page.goto("/reports");
  await page.getByRole("tab", { name: SCHEDULES_TAB_LABEL }).click();
  await expect(page).toHaveURL(/report=schedules/);
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);

  // A time of day of its own, so parallel runs never find each other's row.
  const minute = String(Math.floor(Math.random() * 60)).padStart(2, "0");
  const when = `Every Monday at 12:${minute}`;
  await page.getByRole("button", { name: "New schedule" }).click();
  const sheet = page.getByRole("dialog", { name: "New schedule" });
  await sheet.getByLabel("At").fill(`12:${minute}`);
  await sheet.getByRole("button", { name: "Save schedule" }).click();
  await expect(sheet.getByText("Choose at least one person.")).toBeVisible();

  await sheet.getByRole("checkbox").first().check();
  await sheet.getByRole("button", { name: "Save schedule" }).click();
  await expect(sheet).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: when });
  await expect(row).toBeVisible();
  await expect(row.getByText("Not sent yet")).toBeVisible();

  await row.getByRole("button", { name: /^Pause/ }).click();
  await expect(row.getByText("Paused", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: /^Resume/ }).click();
  await expect(row.getByText("Paused", { exact: true })).toHaveCount(0);

  await row.getByRole("button", { name: /^Delete/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete schedule" }).click();
  await expect(row).toHaveCount(0);
  expect(errors.filter(handled(400))).toEqual([]);
});

test("the Schedules tab is not offered to Team Leads or Accounts", async ({ page }) => {
  for (const role of ["TL", "ACCOUNTS"] as const) {
    await signInAs(page, role);
    await page.goto("/reports");
    await expect(page.getByRole("tab", { name: SCHEDULES_TAB_LABEL })).toHaveCount(0);
  }
});
