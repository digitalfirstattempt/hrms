import { ROLE_LABEL, ROLES, canGrantRewards, canSetTargets } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

// Each role gets the performance view its role allows: the leaderboard, teams and rewards tabs for the people who run a team,
// the Give reward button only for Owner and Managers, a recruiter's own month and rank, and no access for Accounts.
// The numbers are compared with direct counts in the API e2e suite (`apps/api/test/performance.e2e-spec.ts`).
for (const role of ROLES) {
  test(`performance for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await signInAs(page, role);
    await page.goto("/performance");

    if (role === "ACCOUNTS") {
      await expect(page.getByText("No access", { exact: true })).toBeVisible();
    } else if (canSetTargets(role)) {
      await expect(page.getByRole("heading", { name: "Performance", level: 1 })).toBeVisible();
      await expect(page.getByRole("tablist").first().getByRole("tab")).toHaveText(["Leaderboard", "Teams", "Rewards"]);
      await expect(page.getByRole("tablist", { name: "Rank by" }).getByRole("tab")).toHaveText(["Joinings", "Score"]);
      await expect(page.getByRole("button", { name: "Give reward" })).toHaveCount(canGrantRewards(role) ? 1 : 0);
      await expect(page.getByRole("table").or(page.getByText("No recruiters to rank yet"))).toBeVisible();

      await page.getByRole("tab", { name: "Rewards" }).click();
      await expect(page).toHaveURL(/tab=rewards/);
      await expect(page.getByText(/^No rewards for /).or(page.getByRole("article").first())).toBeVisible();
    } else {
      await expect(page.getByRole("heading", { name: "Targets & rewards", level: 1 })).toBeVisible();
      await expect(page.getByText("Your rank", { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Your rewards" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Give reward" })).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
}
