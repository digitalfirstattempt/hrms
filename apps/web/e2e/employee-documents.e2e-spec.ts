import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs, userFor } from "./users";

/** A small PDF: the API checks the `%PDF` signature, not the rest (D-056). */
const pdf = (text: string) => Buffer.from(`%PDF-1.7\n${text}\n%%EOF\n`);

/** The signed-in user's id and name, through the page's own session. */
async function me(page: Page): Promise<{ id: string; name: string }> {
  const response = await page.request.get(`${API_URL}/auth/me`);
  expect(response.ok(), "read the session user").toBe(true);
  return (await response.json()) as { id: string; name: string };
}

/** The id of the person with this email, read through the directory as the signed-in user. */
async function employeeId(page: Page, email: string): Promise<string> {
  const response = await page.request.get(`${API_URL}/employees`, { params: { q: email } });
  expect(response.ok(), `find ${email}`).toBe(true);
  const { items } = (await response.json()) as { items: { id: string; email: string }[] };
  const match = items.find((item) => item.email === email);
  if (!match) throw new Error(`${email} is not in the directory.`);
  return match.id;
}

/** Opens a person's detail sheet from the directory, searched by email so only their row shows. */
async function openEmployee(page: Page, name: string, email: string) {
  await page.goto(`/employees?q=${encodeURIComponent(email)}`);
  await page.getByRole("button", { name, exact: true }).click();
  return page.getByRole("dialog", { name });
}

test("the Owner adds a PDF to a Deepa, downloads it and archives it", async ({ page }) => {
  const runId = Date.now().toString(36);
  await signInAs(page, "BOSS");
  const owner = await me(page);
  const person = { name: `Deepa Docs ${runId}`, email: `deepa.docs.${runId}@firstattempt.test` };
  const created = await page.request.post(`${API_URL}/employees`, {
    data: { ...person, password: randomBytes(12).toString("base64url"), role: "MANAGER", reportsToId: owner.id, employeeType: "FULL_TIME", paymentFrequency: "MONTHLY" },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add the person").toBe(true);

  const sheet = await openEmployee(page, person.name, person.email);
  const documents = sheet.getByRole("region", { name: "Documents" });
  await expect(documents.getByText("No documents yet. Add the first one below.")).toBeVisible();

  // A file of the wrong type is refused before it is sent, and Upload stays off.
  const picker = documents.getByLabel("Add a document");
  await picker.setInputFiles({ name: "Deepa offer letter.docx", mimeType: "application/msword", buffer: Buffer.from("Deepa") });
  await expect(documents.getByText("The document must be a PDF, JPG or PNG file.")).toBeVisible();
  await expect(documents.getByRole("button", { name: "Upload" })).toBeDisabled();

  const fileName = `Deepa offer letter ${runId}.pdf`;
  const content = pdf(`Deepa offer letter ${runId}`);
  await picker.setInputFiles({ name: fileName, mimeType: "application/pdf", buffer: content });
  await documents.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText(`${fileName} added.`)).toBeVisible();
  const row = documents.getByRole("listitem").filter({ hasText: fileName });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(`added by ${owner.name}`);

  const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe(fileName);
  expect(await readFile(await download.path())).toEqual(content);

  await row.getByRole("button", { name: `Archive ${fileName}` }).click();
  const confirm = page.getByRole("dialog", { name: `Archive ${fileName}?` });
  await expect(confirm).toContainText(`It leaves ${person.name}'s documents list`);
  await confirm.getByRole("button", { name: "Archive document" }).click();
  await expect(page.getByText(`${fileName} archived.`)).toBeVisible();
  await expect(documents.getByRole("listitem")).toHaveCount(0);
  await expect(documents.getByText("No documents yet. Add the first one below.")).toBeVisible();
});

test("a Recruiter sees only their own Documents section, read-only (D-056)", async ({ page }) => {
  const runId = Date.now().toString(36);
  const recruiter = userFor("RECRUITER");
  const teamLead = userFor("TL");

  // The Owner adds one document to the run's Recruiter through the API.
  await signInAs(page, "BOSS");
  const recruiterId = await employeeId(page, recruiter.email);
  const teamLeadId = await employeeId(page, teamLead.email);
  const fileName = `Deepa ID proof ${runId}.pdf`;
  const uploaded = await page.request.post(`${API_URL}/employees/${recruiterId}/documents`, {
    multipart: { file: { name: fileName, mimeType: "application/pdf", buffer: pdf(`Deepa ID proof ${runId}`) } },
    headers: WRITE_HEADERS,
  });
  expect(uploaded.status(), "upload as the Owner").toBe(201);

  await signInAs(page, "RECRUITER");
  let sheet = await openEmployee(page, recruiter.name, recruiter.email);
  const documents = sheet.getByRole("region", { name: "Documents" });
  await expect(documents.getByText("Your documents. Only the Owner and Accounts can add them.")).toBeVisible();
  const row = documents.getByRole("listitem").filter({ hasText: fileName });
  await expect(row).toHaveCount(1);
  const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe(fileName);
  // Read-only: no upload form and no archive button.
  await expect(documents.getByLabel("Add a document")).toHaveCount(0);
  await expect(documents.getByRole("button", { name: `Archive ${fileName}` })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // Someone else's sheet has no Documents section, and the API refuses the list with a 403.
  sheet = await openEmployee(page, teamLead.name, teamLead.email);
  await expect(sheet.getByText(teamLead.email)).toBeVisible();
  await expect(sheet.getByRole("region", { name: "Documents" })).toHaveCount(0);
  const others = await page.request.get(`${API_URL}/employees/${teamLeadId}/documents`);
  expect(others.status(), "another person's documents").toBe(403);
});
