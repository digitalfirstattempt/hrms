import { JOINING_STATUS_LABEL } from "@fa/shared";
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
  // Adding to a job needs an Interested contact (T-2057).
  await post(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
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
  // Adding to a job needs an Interested contact (T-2057).
  await post(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  const submission = await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await post(`/submissions/${submission.id}/move`, { stage: "SELECTED" });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  await post("/joinings", { submissionId: submission.id, joiningDate: today });

  await page.goto("/joinings?view=today");
  const row = page.getByRole("row").filter({ hasText: candidateName });
  await expect(row.getByText(JOINING_STATUS_LABEL.SCHEDULED)).toBeVisible();

  // Last working day from the edit form.
  await row.getByRole("button", { name: `Edit joining of ${candidateName}` }).click();
  await page.getByLabel("Last working day").fill(today);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Joining saved.")).toBeVisible();

  // Joined, then Active, from the status section.
  await row.getByRole("button", { name: `Edit joining of ${candidateName}` }).click();
  await expect(page.getByLabel("Last working day")).toHaveValue(today);
  await page.getByRole("button", { name: "Update status" }).click();
  await expect(page.getByText(`${candidateName} is now ${JOINING_STATUS_LABEL.JOINED}.`)).toBeVisible();
  await expect(row.getByText(JOINING_STATUS_LABEL.JOINED, { exact: true })).toBeVisible();
  await row.getByRole("button", { name: `Edit joining of ${candidateName}` }).click();
  await expect(page.getByRole("combobox", { name: "Change status to" })).toHaveText("Active");
  await page.getByRole("button", { name: "Update status" }).click();
  await expect(page.getByText(`${candidateName} is now Active.`)).toBeVisible();

  await page.getByRole("combobox", { name: "Filter by status" }).click();
  await page.getByRole("option", { name: "Active" }).click();
  await expect(page).toHaveURL(/status=ACTIVE/);
  await expect(row.getByText("Active", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Filter by status" }).click();
  await page.getByRole("option", { name: JOINING_STATUS_LABEL.DROPPED }).click();
  await expect(page.getByText(candidateName, { exact: true })).toHaveCount(0);
});

// T-1699: the client form sets the replacement deadline days; a Manager opens, cancels, reopens and links a replacement case.
test("a Manager opens, cancels and links a replacement case in the browser", async ({ page }) => {
  const run = Date.now().toString(36);
  const clientName = `Deepa Textiles ${run}`;
  const dropped = `Deepa Dropped ${run}`;
  const replacement = `Deepa Replacement ${run}`;
  await signInAs(page, "MANAGER");

  await page.goto("/clients");
  await page.getByRole("button", { name: "Add client" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add client" });
  await sheet.getByLabel("Client name").fill(clientName);
  await sheet.getByRole("tab", { name: "Replacement policy" }).click();
  await sheet.getByLabel("Replacement deadline days").fill("10");
  await sheet.getByRole("button", { name: "Add client" }).click();
  await expect(page.getByText(`${clientName} added.`)).toBeVisible();

  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const clients = (await (await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(clientName)}`)).json()) as {
    items: { id: string; replacementDeadlineDays: number | null }[];
  };
  expect(clients.items[0]?.replacementDeadlineDays).toBe(10);
  const requirement = await createApprovedRequirement(page, { clientId: clients.items[0]?.id, title: `Telecaller ${run}`, openings: 2, replacementDays: 90 });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const placed = async (name: string) => {
    const candidate = await post("/candidates", { name, phone: randomPhone() });
    // Adding to a job needs an Interested contact (T-2057).
    await post(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
    const submission = await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
    await post(`/submissions/${submission.id}/move`, { stage: "SELECTED" });
    await post("/joinings", { submissionId: submission.id, joiningDate: today });
    await post(`/submissions/${submission.id}/move`, { stage: "JOINED" });
    return submission.id;
  };
  const droppedSubmission = await placed(dropped);
  await placed(replacement);
  await post(`/submissions/${droppedSubmission}/move`, { stage: "DROPPED" });

  const openCase = async () => {
    await page.goto("/joinings?view=dropped");
    await page.getByRole("button", { name: `Edit joining of ${dropped}` }).click();
    await page.getByRole("button", { name: "Open replacement case" }).click();
    await expect(page.getByText(/Replacement case opened/)).toBeVisible();
  };
  await openCase();

  await page.goto("/joinings?view=replacements");
  await page.getByRole("button", { name: `Cancel replacement case for ${dropped}` }).click();
  await page.getByLabel(/^Reason/).fill("The client withdrew the opening.");
  await page.getByRole("button", { name: "Cancel case" }).click();
  await expect(page.getByText("Replacement case cancelled.")).toBeVisible();

  await openCase();
  await page.goto("/joinings?view=replacements");
  await page.getByRole("button", { name: `Link replacement for ${dropped}` }).click();
  await page.getByRole("searchbox", { name: "Replacement" }).fill(replacement);
  await page.getByRole("button", { name: new RegExp(replacement) }).click();
  await page.getByRole("button", { name: "Link replacement" }).click();
  await expect(page.getByText(`${replacement} replaces ${dropped}.`)).toBeVisible();
  await expect(page.getByText(`Replaced by ${replacement}`)).toBeVisible();
});
