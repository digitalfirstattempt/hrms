import { expect, test } from "@playwright/test";
import { formatBusinessDay, todayInIndia } from "../lib/datetime";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

test("a Manager schedules an interview for today and sees it on the dashboard and in the week calendar", async ({ page }) => {
  const run = Date.now().toString(36);
  const candidateName = `Deepa Candidate ${run}`;
  await signInAs(page, "MANAGER");

  // A candidate in the pipeline: the Manager's own client and requirement, through the API as the app does.
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Telecaller ${run}`, openings: 1 });
  const candidate = await post("/candidates", { name: candidateName, phone: randomPhone() });
  // Adding to a job needs an Interested contact (T-2057).
  await post(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });

  await page.goto("/interviews");
  await page.getByRole("button", { name: "Schedule interview" }).click();
  const sheet = page.getByRole("dialog", { name: "Schedule interview" });
  await sheet.getByRole("searchbox").fill(candidateName);
  await sheet.getByRole("button", { name: new RegExp(candidateName) }).click();
  await sheet.getByRole("button", { name: "Schedule interview" }).click();
  await expect(page.getByText("Interview scheduled.")).toBeVisible();
  await expect(sheet).toBeHidden();

  await page.goto("/dashboard");
  const today = page.getByRole("region", { name: "Today's schedule", exact: true });
  await expect(today).toContainText(candidateName);
  await expect(today).toContainText("Round 1");

  // The week calendar (T-766): the round sits under today, leaves with Next week, comes back with This week and opens its sheet.
  await page.goto("/interviews?when=WEEK");
  const week = page.getByRole("region", { name: "Week" });
  const day = week.getByRole("region", { name: formatBusinessDay(todayInIndia()) });
  await expect(day).toContainText(candidateName);
  await week.getByRole("button", { name: "Next week" }).click();
  await expect(page).toHaveURL(/week=\d{4}-\d{2}-\d{2}/);
  await expect(week).not.toContainText(candidateName);
  await week.getByRole("button", { name: "This week" }).click();
  await expect(page).not.toHaveURL(/week=/);
  await day.getByRole("button", { name: new RegExp(candidateName) }).click();
  await expect(page.getByRole("dialog", { name: `Round 1: ${candidateName}` })).toBeVisible();
});

test("the result filter covers Rejected, Not interested, Hold and Pending, and clears (T-2332)", async ({ page }) => {
  await signInAs(page, "MANAGER");
  await page.goto("/interviews?result=PENDING");
  const filter = page.getByRole("group", { name: "Filter by result" });
  for (const name of ["Selected", "Rejected", "Not interested", "Hold", "Pending"]) {
    await expect(filter.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(filter.getByRole("button", { name: "Pending", exact: true })).toHaveAttribute("aria-pressed", "true");
  await filter.getByRole("button", { name: "Rejected", exact: true }).click();
  await expect(page).toHaveURL(/result=REJECTED/);
  await filter.getByRole("button", { name: /Clear/ }).click();
  await expect(page).not.toHaveURL(/result=/);
});
