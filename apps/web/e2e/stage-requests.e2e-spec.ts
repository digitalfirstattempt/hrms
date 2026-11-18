import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs, userFor } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

// T-814: at 375px the Requests table once showed only the candidate column, so a Recruiter could not see the status or
// reach Cancel without scrolling sideways. The move, who asked and the status now stack under the candidate.
test("at 375px a Recruiter sees a request's move, status and Cancel without scrolling sideways (T-814)", async ({ page }) => {
  const run = Date.now().toString(36);
  const candidateName = `Deepa Mobile ${run}`;
  const send = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };

  // The Manager's client and requirement, assigned to the Recruiter's Team Lead and the Recruiter.
  await signInAs(page, "MANAGER");
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await send("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: `Telecaller ${run}`, openings: 1 });
  const recruiter = userFor("RECRUITER");

  await signInAs(page, "BOSS");
  const people = (await (await page.request.get(`${API_URL}/employees?q=${encodeURIComponent(recruiter.email)}`)).json()) as { items: { id: string; email: string }[] };
  const recruiterId = people.items.find((person) => person.email === recruiter.email)?.id;
  expect(recruiterId, "the Recruiter test user").toBeTruthy();
  await send(`/requirements/${requirement.id}/assignments`, { userId: recruiterId });

  // The Recruiter puts a candidate forward and asks to move them to Selected.
  await signInAs(page, "RECRUITER");
  const candidate = await send("/candidates", { name: candidateName, phone: randomPhone() });
  // Adding to a job needs an Interested contact (T-2057).
  await send(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  const submission = await send("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  await send("/stage-change-requests", { submissionId: submission.id, stage: "SELECTED", note: "Client liked the profile" });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/candidates/requests?view=all&q=${encodeURIComponent(candidateName)}`);
  const row = page.getByRole("row", { name: new RegExp(candidateName) });
  await expect(row.getByText("Pending").filter({ visible: true })).toBeInViewport({ ratio: 1 });
  await expect(row.getByText("Client liked the profile").filter({ visible: true })).toBeInViewport({ ratio: 1 });
  await expect(row.getByRole("button", { name: `Cancel request for ${candidateName}` })).toBeInViewport({ ratio: 1 });
  // Nothing needs the table's own sideways scroll at this width.
  const container = page.locator('[data-slot="table-container"]');
  expect(await container.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
