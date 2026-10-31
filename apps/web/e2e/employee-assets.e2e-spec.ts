import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs, userFor } from "./users";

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

/** Adds an asset through the API as the signed-in Owner or Manager. */
async function addAsset(page: Page, tag: string): Promise<string> {
  const response = await page.request.post(`${API_URL}/assets`, { data: { type: "LAPTOP", tag, serial: `SN-${tag}` }, headers: WRITE_HEADERS });
  expect(response.status(), "add the asset").toBe(201);
  return ((await response.json()) as { id: string }).id;
}

test("the Owner assigns a laptop to Deepa, it shows on her profile, a second assignment is refused until it is returned (F-053)", async ({ page }) => {
  const runId = Date.now().toString(36);
  const tag = `E2E-${runId}`.toUpperCase();
  await signInAs(page, "BOSS");
  const ownerId = ((await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string }).id;
  const person = { name: `Deepa Assets ${runId}`, email: `deepa.assets.${runId}@firstattempt.test` };
  const created = await page.request.post(`${API_URL}/employees`, {
    data: { ...person, password: randomBytes(12).toString("base64url"), role: "MANAGER", reportsToId: ownerId, employeeType: "FULL_TIME", paymentFrequency: "MONTHLY" },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add the person").toBe(true);

  const sheet = await openEmployee(page, person.name, person.email);
  await sheet.getByRole("tab", { name: "Assets" }).click();
  const assets = sheet.getByRole("region", { name: "Assets" });
  await expect(assets.getByText("No assets yet. Assign the first one.")).toBeVisible();

  // Add the laptop to stock from the form, then assign it.
  await assets.getByRole("button", { name: "Assign asset" }).click();
  await assets.getByRole("button", { name: "Add a new asset" }).click();
  await assets.getByLabel("Asset tag").fill(tag.toLowerCase());
  await assets.getByLabel("Serial number").fill(`SN-${tag}`);
  await assets.getByRole("button", { name: "Add asset" }).click();
  await expect(page.getByText(`${tag} added to stock.`)).toBeVisible();
  await assets.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(page.getByText(`${tag} assigned to ${person.name}.`)).toBeVisible();
  const row = assets.getByRole("listitem").filter({ hasText: tag });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Laptop");
  await expect(row).toContainText("Holding");

  // A second assignment of the same asset is refused with a clear sentence.
  const assetList = await page.request.get(`${API_URL}/assets`, { params: { q: tag } });
  const { items } = (await assetList.json()) as { items: { id: string }[] };
  const refused = await page.request.post(`${API_URL}/employees/${ownerId}/assets`, { data: { assetId: items[0].id }, headers: WRITE_HEADERS });
  expect(refused.status()).toBe(409);
  expect(((await refused.json()) as { message: string }).message).toBe(`This asset is already assigned to ${person.name}. Take it back before you assign it again.`);

  // Taken back from the sheet: the history stays, and the asset can go to someone else.
  await row.getByRole("button", { name: `Take back ${tag}` }).click();
  const confirm = page.getByRole("dialog", { name: `Take back laptop ${tag}?` });
  await confirm.getByRole("button", { name: "Take back", exact: true }).click();
  await expect(page.getByText(`${tag} is back in stock.`)).toBeVisible();
  await expect(row).toContainText("Returned");
  await expect(row.getByRole("button", { name: `Take back ${tag}` })).toHaveCount(0);
  const again = await page.request.post(`${API_URL}/employees/${ownerId}/assets`, { data: { assetId: items[0].id }, headers: WRITE_HEADERS });
  expect(again.status(), "assign again after the return").toBe(201);
});

test("a Recruiter sees their own Assets tab read-only, and no tab on someone else's sheet", async ({ page }) => {
  const runId = Date.now().toString(36);
  const recruiter = userFor("RECRUITER");
  const teamLead = userFor("TL");

  await signInAs(page, "BOSS");
  const recruiterId = await employeeId(page, recruiter.email);
  const teamLeadId = await employeeId(page, teamLead.email);
  const tag = `E2E-RO-${runId}`.toUpperCase();
  const assetId = await addAsset(page, tag);
  const given = await page.request.post(`${API_URL}/employees/${recruiterId}/assets`, { data: { assetId }, headers: WRITE_HEADERS });
  expect(given.status(), "assign as the Owner").toBe(201);

  await signInAs(page, "RECRUITER");
  let sheet = await openEmployee(page, recruiter.name, recruiter.email);
  await sheet.getByRole("tab", { name: "Assets" }).click();
  const assets = sheet.getByRole("region", { name: "Assets" });
  await expect(assets.getByText("Company property you hold. The Owner or your manager gives it out and takes it back.")).toBeVisible();
  const row = assets.getByRole("listitem").filter({ hasText: tag });
  await expect(row).toContainText("Holding");
  await expect(assets.getByRole("button", { name: "Assign asset" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: /Take back/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  sheet = await openEmployee(page, teamLead.name, teamLead.email);
  await expect(sheet.getByText(teamLead.email)).toBeVisible();
  await expect(sheet.getByRole("tab", { name: "Assets" })).toHaveCount(0);
  const others = await page.request.get(`${API_URL}/employees/${teamLeadId}/assets`);
  expect(others.status(), "another person's assets").toBe(403);
});
