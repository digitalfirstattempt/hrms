import { ROLE_LABEL, ROLES } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

// Each role's dashboard loads its tiles from `GET /dashboard` without console errors. Accounts has
// finance tiles and no pipeline; every other role has the pipeline strip. Numbers are checked in the API e2e suite.
for (const role of ROLES) {
  test(`dashboard for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await signInAs(page, role);
    await page.goto("/dashboard");

    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
    const pipeline = page.getByRole("heading", { name: "Pipeline by stage" });
    if (role === "ACCOUNTS") {
      await expect(page.getByText("Pending expenses", { exact: true })).toBeVisible();
      await expect(pipeline).toHaveCount(0);
    } else {
      await expect(page.getByText(/open requirements$/i)).toBeVisible();
      await expect(pipeline).toBeVisible();
    }
    // Payroll tiles are for the Owner and Accounts only.
    await expect(page.getByText("Payslips this month", { exact: true })).toHaveCount(role === "BOSS" || role === "ACCOUNTS" ? 1 : 0);
    // Outstanding and overdue invoice amounts: the Owner and Accounts only (T-515).
    for (const label of ["Outstanding invoices", "Overdue invoices"]) {
      await expect(page.getByText(label, { exact: true })).toHaveCount(role === "BOSS" || role === "ACCOUNTS" ? 1 : 0);
    }
    // The interview status donut: Owner and Manager only (T-776).
    await expect(page.getByRole("heading", { name: "Interviews today by status" })).toHaveCount(role === "BOSS" || role === "MANAGER" ? 1 : 0);
    expect(errors).toEqual([]);
  });
}
