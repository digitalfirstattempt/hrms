import { expect, test } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { signInAsNewPerson } from "./users";

// Calls and activity (T-796, F-081) on My performance, and the console while on it (T-805). A person types in their own
// counts for a day; the month's totals are summed from the days they log. The leaderboard columns and the Owner's
// correction are covered by the API e2e suite (`apps/api/test/daily-counts.e2e-spec.ts`).

test("a Manager logs a day on My performance; the total and the day list show it and survive a reload", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAsNewPerson(page, "MANAGER");
  await page.goto("/my-performance");
  await expect(page.getByRole("heading", { name: "My performance", level: 1 })).toBeVisible();
  await expect(page.getByTestId("total-calls")).toHaveText("0");
  await expect(page.getByText("No days logged this month")).toBeVisible();

  const form = page.getByRole("form", { name: "Log a day" });
  await form.getByLabel("Calls").fill("7");
  await form.getByLabel("Lineups").fill("3");
  await form.getByRole("button", { name: "Save day" }).click();
  await expect(page.getByText(/^Saved .+\.$/)).toBeVisible();
  await expect(page.getByTestId("total-calls")).toHaveText("7");
  await expect(page.getByTestId("total-lineups")).toHaveText("3");
  await expect(page.getByRole("table")).toContainText("7");

  // Saving the same day again replaces its numbers rather than adding to them.
  await form.getByLabel("Calls").fill("4");
  await form.getByRole("button", { name: "Update day" }).click();
  await expect(page.getByTestId("total-calls")).toHaveText("4");

  await page.reload();
  await expect(page.getByTestId("total-calls")).toHaveText("4");
  await expect(page.getByTestId("total-lineups")).toHaveText("3");
  expect(errors).toEqual([]);
});

// The "connection refused" and 401 lines seen while T-796 was verified were not from this page (T-805). Connection refused is the
// browser calling an API that is not up on `NEXT_PUBLIC_API_URL` (a lane whose API was not started, or was restarting). The 401 is
// `GET /auth/me`, which `SessionGate` asks before anyone is signed in; the browser logs every 4xx as a console error. This pins that
// the signed-out visit logs that one 401 and nothing else, and sends the person to sign in.
test("opening My performance signed out logs only the session check's 401 and goes to sign in", async ({ page }) => {
  const errors = consoleErrors(page);
  await page.goto("/my-performance");
  await expect(page).toHaveURL(/\/login\?next=%2Fmy-performance/);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(errors.filter(handled(401))).toEqual([]);
});
