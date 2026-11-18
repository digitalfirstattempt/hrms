import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

// T-770 (D-104): the reminder 30 minutes before an interview is a bell row and one toast per tab; a reload adds neither.
test("an interview 20 minutes away shows one toast and one bell reminder, and a reload does not raise a second", async ({ page }) => {
  const run = Date.now().toString(36);
  const candidateName = `Deepa Candidate ${run}`;
  await signInAs(page, "MANAGER");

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
  const submission = await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await post("/interviews", { submissionId: submission.id, scheduledAt: new Date(Date.now() + 20 * 60_000).toISOString() });

  const reminderCount = async () => {
    const response = await page.request.get(`${API_URL}/notifications?kind=INTERVIEW_REMINDER&unread=true`);
    const body = (await response.json()) as { items: { message: string }[] };
    return body.items.filter((item) => item.message.includes(candidateName)).length;
  };

  await page.goto("/dashboard");
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: candidateName });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  await expect(toast).toContainText(`Telecaller ${run}`);
  expect(await reminderCount()).toBe(1);

  await page.reload();
  await expect(page.getByRole("button", { name: /^Notifications, \d+ unread$/ })).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(toast).toHaveCount(0);
  expect(await reminderCount()).toBe(1);

  await page.getByRole("button", { name: /^Notifications, \d+ unread$/ }).click();
  await expect(page.getByRole("menuitem", { name: new RegExp(candidateName) })).toHaveCount(1);
});
