import { STAGE_LABEL } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

// T-785 (D-120): a Manager prepares an offer letter for a selected candidate, edits it (version 2 keeps version 1)
// and downloads it as a PDF.
test("a Manager prepares an offer letter, edits it into version 2 and downloads the PDF", async ({ page }) => {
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
  await post(`/submissions/${submission.id}/move`, { stage: "SELECTED" });

  await page.goto(`/candidates/pipeline?q=${encodeURIComponent(candidateName)}`);
  await page.getByRole("region", { name: STAGE_LABEL.SELECTED, exact: true }).getByRole("button", { name: new RegExp(`^${candidateName}`) }).click();
  const detail = page.getByRole("dialog", { name: candidateName, exact: true });
  await expect(detail.getByText("No offer letter yet.")).toBeVisible();

  // Prepare: the standard text starts the form; the designation starts as the job title.
  await detail.getByRole("button", { name: "Prepare offer letter" }).click();
  await expect(detail.getByLabel("Designation")).toHaveValue(`Telecaller ${run}`);
  await detail.getByLabel("Joining date").fill("2099-01-05");
  await detail.getByLabel("Annual CTC (₹ a year)").fill("6,00,000");
  await detail.getByRole("button", { name: "Save offer letter" }).click();

  const first = detail.getByRole("listitem").filter({ hasText: "Version 1" });
  await expect(first).toContainText("joins 5 Jan 2099");
  await expect(first).toContainText("₹6,00,000 a year");
  await first.getByRole("button", { name: "Preview" }).click();
  await expect(first).toContainText(`Dear ${candidateName},`);
  await expect(first).toContainText("INR 6,00,000.00");

  // Saving the same values again is refused with the API's sentence.
  await detail.getByRole("button", { name: "Edit letter" }).click();
  await detail.getByRole("button", { name: "Save version 2" }).click();
  await expect(detail.getByText("Nothing changed since version 1.", { exact: false })).toBeVisible();

  // A changed CTC is version 2; version 1 stays listed with its own CTC.
  await detail.getByLabel("Annual CTC (₹ a year)").fill("7,20,000");
  await detail.getByRole("button", { name: "Save version 2" }).click();
  const second = detail.getByRole("listitem").filter({ hasText: "Version 2" });
  await expect(second).toContainText("₹7,20,000 a year");
  await expect(second).toContainText("Current");
  await expect(detail.getByRole("listitem").filter({ hasText: "Version 1" })).toContainText("₹6,00,000 a year");

  // The PDF downloads under the candidate's name and version.
  const download = page.waitForEvent("download");
  await second.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/^offer-letter-deepa-candidate-[a-z0-9]+-v2\.pdf$/);
});

// T-790 (D-123): a version is emailed to the candidate by hand. A candidate without an email is refused with the API's
// sentence and nothing is logged (no mail server is needed for that, so the spec holds with email off).
test("a Manager is told when the candidate has no email, and nothing is logged", async ({ page }) => {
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
  await post(`/submissions/${submission.id}/move`, { stage: "SELECTED" });
  await post("/offer-letters", { submissionId: submission.id, joiningDate: "2099-01-05", designation: "Telecaller", annualCtcPaise: 60_000_000 });

  await page.goto(`/candidates/pipeline?q=${encodeURIComponent(candidateName)}`);
  await page.getByRole("region", { name: STAGE_LABEL.SELECTED, exact: true }).getByRole("button", { name: new RegExp(`^${candidateName}`) }).click();
  const detail = page.getByRole("dialog", { name: candidateName, exact: true });
  const version = detail.getByRole("listitem").filter({ hasText: "Version 1" });

  await version.getByRole("button", { name: "Email to candidate" }).click();
  const confirm = page.getByRole("dialog", { name: `Email version 1 to ${candidateName}?` });
  await confirm.getByRole("button", { name: "Send email" }).click();
  await expect(page.getByText("The candidate has no email address.", { exact: false })).toBeVisible();

  await version.getByRole("button", { name: "Emails sent" }).click();
  await expect(version.getByText("Not emailed yet.")).toBeVisible();
});
