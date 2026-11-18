import { QUICK_ACTION_LABEL, QUICK_ACTION_SLUG, QUICK_ACTIONS, quickActionsForRole, ROLE_LABEL, ROLES } from "@fa/shared";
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

    await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/, level: 1 })).toBeVisible();
    // Six headline tiles show; the rest sit behind "Show N more numbers".
    const more = page.getByRole("button", { name: /more numbers/i });
    await expect(page.getByText("Loading", { exact: true })).toHaveCount(0);
    // Retried: a click before the page hydrates opens nothing, and the button keeps saying "Show".
    if ((await more.count()) > 0) {
      await expect(async () => {
        if (/^Show/.test((await more.textContent()) ?? "")) await more.click();
        await expect(more).toHaveText(/^Hide/, { timeout: 1_000 });
      }).toPass();
    }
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
    await expect(page.getByRole("heading", { name: "Today's interview status" })).toHaveCount(role === "BOSS" || role === "MANAGER" ? 1 : 0);
    // The revenue chart: Owner and Manager only (T-780); only the Owner is offered the target.
    await expect(page.getByRole("heading", { name: "Revenue overview", exact: true })).toHaveCount(role === "BOSS" || role === "MANAGER" ? 1 : 0);
    // Revenue tiles (T-808): the Owner, Manager and Accounts. The trend chart is every role's; Accounts' is revenue.
    for (const label of ["Invoiced this month", "Collected this month"]) {
      await expect(page.getByText(label, { exact: true })).toHaveCount(role === "BOSS" || role === "MANAGER" || role === "ACCOUNTS" ? 1 : 0);
    }
    await expect(page.getByRole("heading", { name: "Last 6 months", exact: true })).toBeVisible();
    // Targets against achievement (T-808): Owner, Manager and Recruiter always; a Team Lead only while team leads have targets (a setting other specs flip), Accounts never.
    const targets = page.getByRole("heading", { name: /^(My performance|Team targets) this month$/ });
    if (role === "ACCOUNTS") await expect(targets).toHaveCount(0);
    else if (role !== "TL") await expect(targets).toBeVisible();
    // Quick actions (T-777): exactly the buttons the role's create routes allow.
    const quick = page.getByRole("region", { name: "Quick actions" });
    for (const action of QUICK_ACTIONS) {
      await expect(quick.getByRole("link", { name: QUICK_ACTION_LABEL[action] })).toHaveCount(quickActionsForRole(role).includes(action) ? 1 : 0);
    }
    // Alerts and to-dos (T-779): every role has at least the policies alert, so the panel is there.
    await expect(page.getByRole("heading", { name: "Alerts & notifications" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

// Each quick action opens its module's own create form once and leaves no `?new=1` behind.
test("quick actions open the create forms", async ({ page }) => {
  await signInAs(page, "BOSS");
  for (const action of QUICK_ACTIONS) {
    await page.goto("/dashboard");
    await page.getByRole("region", { name: "Quick actions" }).getByRole("link", { name: QUICK_ACTION_LABEL[action] }).click();
    await expect(page).toHaveURL(new RegExp(`/${QUICK_ACTION_SLUG[action]}$`));
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});
