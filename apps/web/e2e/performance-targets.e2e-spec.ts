import { expect, test, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

// Daily and team targets (T-817, F-067) on Performance. The counts and the data scope are covered by the API e2e suite
// (`apps/api/test/daily-team-targets.e2e-spec.ts`); this pins the two forms and what each role's page shows. The shared
// test people repeat their names from run to run, so what a later step reads is set by id through the API first.

const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);

async function idOf(page: Page, role: "TL" | "RECRUITER") {
  await signInAs(page, role);
  return ((await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string }).id;
}

test("the Owner sets a daily goal and a team target in the forms", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  await page.goto("/performance");
  await expect(page.getByRole("heading", { name: "Performance", level: 1 })).toBeVisible();

  await page.getByPlaceholder("Search recruiter").fill("Deepa (Recruiter)");
  await expect(page.getByRole("columnheader", { name: "Today" })).toBeVisible();
  await page.getByRole("button", { name: /Set targets for Deepa \(Recruiter\)/ }).first().click();
  await page.getByLabel("Daily submissions target").fill("3");
  await page.getByLabel("Daily joinings target").fill("1");
  await page.getByRole("button", { name: "Save targets" }).click();
  await expect(page.getByText("Targets saved for Deepa (Recruiter).")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: /Deepa \(Recruiter\) submissions today: \d+ of 3/ }).first()).toBeVisible();

  await page.getByRole("tab", { name: "Teams" }).click();
  await page.getByRole("button", { name: /Set team target for Deepa \(Team Lead\)/ }).first().click();
  await page.getByLabel("Team submissions target").fill("30");
  await page.getByLabel("Team joinings target").fill("3");
  await page.getByRole("button", { name: "Save team target" }).click();
  await expect(page.getByText("Team target saved for Deepa (Team Lead).")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: /Deepa \(Team Lead\) team submissions: \d+ of 30/ }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("a recruiter sees today's goal on their card; the Team Lead sees only their own team", async ({ page }) => {
  const recruiterId = await idOf(page, "RECRUITER");
  const teamLeadId = await idOf(page, "TL");
  await signInAs(page, "BOSS");
  const targets = await page.request.put(`${API_URL}/performance/targets`, {
    data: { userId: recruiterId, month, submissionsTarget: 40, joiningsTarget: 4, dailySubmissionsTarget: 7, dailyJoiningsTarget: 2 },
    headers: WRITE_HEADERS,
  });
  expect(targets.ok(), "set the daily goal").toBe(true);
  const team = await page.request.put(`${API_URL}/performance/teams/targets`, {
    data: { teamLeadId, month, submissionsTarget: 55, joiningsTarget: 5 },
    headers: WRITE_HEADERS,
  });
  expect(team.ok(), "set the team target").toBe(true);

  await signInAs(page, "RECRUITER");
  await page.goto("/performance");
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: /Submissions today: \d+ of 7/ })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: /Joinings today: \d+ of 2/ })).toBeVisible();

  await signInAs(page, "TL");
  await page.goto("/performance?tab=teams");
  await expect(page.getByRole("progressbar", { name: /team submissions: \d+ of 55/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Set team target/ })).toHaveCount(0);
  await expect(page.getByRole("row")).toHaveCount(2);
});
