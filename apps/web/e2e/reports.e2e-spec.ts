import { readFile } from "node:fs/promises";
import { REPORT_LABEL, ROLE_LABEL, ROLES, reportsForRole } from "@fa/shared";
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
      await expect(page.getByRole("tab")).toHaveText(kinds.map((kind) => REPORT_LABEL[kind]));
      await expect(page.getByRole("tab", { selected: true })).toHaveText(REPORT_LABEL[kinds[0]]);

      // The table (or its empty state) has loaded before the export is asked for.
      const total = page.getByRole("row").filter({ hasText: /^Total/ });
      await expect(total).toBeVisible();
      const labels = (await page.getByRole("columnheader").allTextContents()).map((label) => label.trim().toLowerCase());

      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export CSV" }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/^[a-z-]+-performance-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
      const csv = await readFile(await file.path(), "utf8");
      const header = csv.replace(/^﻿/, "").split("\r\n")[0].split(",");
      expect(header.map((label) => label.toLowerCase())).toEqual(labels);
    }
    expect(errors).toEqual([]);
  });
}
