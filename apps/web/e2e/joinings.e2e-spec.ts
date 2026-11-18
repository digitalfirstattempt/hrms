import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

/** Tomorrow in India as `YYYY-MM-DD` (`en-CA` formats a date that way). */
function tomorrowInIndia() {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

// T-767: the dashboard's joinings tile opens Today; a joining dated tomorrow shows under Tomorrow and not Today.
test("a joining dated tomorrow shows under Tomorrow, not Today", async ({ page }) => {
  const run = Date.now().toString(36);
  const candidateName = `Deepa Candidate ${run}`;
  await signInAs(page, "MANAGER");

  // A selected candidate with a joining date tomorrow: the Manager's own client, through the API as the app does.
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Telecaller ${run}`, openings: 1 });
  const candidate = await post("/candidates", { name: candidateName, phone: randomPhone() });
  const submission = await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await post(`/submissions/${submission.id}/move`, { stage: "SELECTED" });
  await post("/joinings", { submissionId: submission.id, joiningDate: tomorrowInIndia() });

  await page.goto("/dashboard");
  await page.getByRole("link", { name: /Joinings this month/ }).click();
  await expect(page).toHaveURL(/\/joinings\?view=today$/);
  await expect(page.getByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
  // Wait for today's list (other runs may have joinings today) before checking the candidate is not in it.
  await expect(page.getByText("No joinings today.").or(page.getByRole("table"))).toBeVisible();
  await expect(page.getByText(candidateName, { exact: true })).toHaveCount(0);

  await page.getByRole("tab", { name: "Tomorrow" }).click();
  await expect(page).toHaveURL(/view=tomorrow/);
  await expect(page.getByText(candidateName, { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Today" }).click();
  await expect(page.getByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(candidateName, { exact: true })).toHaveCount(0);
});

// T-2061 (D-2190): the Manager sets the last working day and the status from the joining sheet; the list filters by status.
test("the joining sheet sets the last working day and the status, and the list filters by status", async ({ page }) => {
  const run = Date.now().toString(36);
  const candidateName = `Deepa Joiner ${run}`;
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
  const submission = await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await post(`/submissions/${submission.id}/move`, { stage: "SELECTED" });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  await post("/joinings", { submissionId: submission.id, joiningDate: today });

  await page.goto("/joinings?view=today");
  const row = page.getByRole("row").filter({ hasText: candidateName });
  await expect(row.getByText("Scheduled")).toBeVisible();

  // Last working day from the edit form.
  await row.getByRole("button", { name: `Edit joining of ${candidateName}` }).click();
  await page.getByLabel("Last working day").fill(today);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Joining saved.")).toBeVisible();

  // Joined, then Active, from the status section.
  await row.getByRole("button", { name: `Edit joining of ${candidateName}` }).click();
  await expect(page.getByLabel("Last working day")).toHaveValue(today);
  await page.getByRole("button", { name: "Update status" }).click();
  await expect(page.getByText(`${candidateName} is now Joined.`)).toBeVisible();
  await expect(row.getByText("Joined", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: `Edit joining of ${candidateName}` }).click();
  await expect(page.getByRole("combobox", { name: "Change status to" })).toHaveText("Active");
  await page.getByRole("button", { name: "Update status" }).click();
  await expect(page.getByText(`${candidateName} is now Active.`)).toBeVisible();

  await page.getByRole("combobox", { name: "Filter by status" }).click();
  await page.getByRole("option", { name: "Active" }).click();
  await expect(page).toHaveURL(/status=ACTIVE/);
  await expect(row.getByText("Active", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Filter by status" }).click();
  await page.getByRole("option", { name: "Dropped" }).click();
  await expect(page.getByText(candidateName, { exact: true })).toHaveCount(0);
});
