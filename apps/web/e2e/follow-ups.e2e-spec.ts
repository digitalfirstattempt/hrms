import { expect, type Page, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

/** Opens the Add follow-up sheet; the click is retried because before the page hydrates it opens nothing. */
async function openAddFollowUp(page: Page) {
  const sheet = page.getByRole("dialog", { name: "Add follow-up" });
  await expect(async () => {
    await page.getByRole("button", { name: "Add follow-up" }).first().click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return sheet;
}

test("a follow-up shows its candidate and links to them (T-410)", async ({ page }) => {
  const runId = Date.now().toString(36);
  const name = `Deepa Textiles ${runId}`;
  const title = `Call about the offer ${runId}`;
  const phone = `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;
  await signInAs(page, "RECRUITER");
  const created = await page.request.post(`${API_URL}/candidates`, { data: { name, phone }, headers: WRITE_HEADERS });
  expect(created.ok(), "create the candidate").toBe(true);

  await page.goto("/follow-ups");
  const sheet = await openAddFollowUp(page);
  await sheet.getByLabel("Who and why").fill(title);
  await sheet.getByRole("searchbox").fill(name);
  await sheet.getByRole("button", { name: new RegExp(name) }).click();
  await expect(sheet.getByRole("button", { name: `Remove ${name}` })).toBeVisible();
  await sheet.getByRole("button", { name: "Add follow-up" }).click();
  await expect(page.getByText("Follow-up added.")).toBeVisible();
  await expect(sheet).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: title });
  await expect(row).toHaveCount(1);
  const link = row.getByRole("link", { name: new RegExp(name) });
  await expect(link).toContainText(/CAND-\d{4,}/);
  await link.click();

  await expect(page).toHaveURL(/\/candidates\?candidate=/);
  const detail = page.getByRole("dialog");
  await expect(detail.getByText(name)).toBeVisible();
  await expect(detail.getByText(phone)).toBeVisible();
});

test("a follow-up without a candidate shows no candidate link", async ({ page }) => {
  const title = `Remind about the CV ${Date.now().toString(36)}`;
  await signInAs(page, "RECRUITER");
  await page.goto("/follow-ups");
  const sheet = await openAddFollowUp(page);
  await sheet.getByLabel("Who and why").fill(title);
  await sheet.getByRole("button", { name: "Add follow-up" }).click();
  await expect(sheet).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: title });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("link")).toHaveCount(0);
});

test("a page past the end jumps to the last page instead of an empty list (T-716)", async ({ page }) => {
  const title = `Chase the notice period ${Date.now().toString(36)}`;
  await signInAs(page, "RECRUITER");
  await page.goto("/follow-ups");
  const sheet = await openAddFollowUp(page);
  await sheet.getByLabel("Who and why").fill(title);
  await sheet.getByRole("button", { name: "Add follow-up" }).click();
  await expect(sheet).toBeHidden();

  await page.goto("/follow-ups?page=99");
  await expect(page.getByRole("row").filter({ hasText: title })).toHaveCount(1);
  await expect(page).not.toHaveURL(/page=99/);
  await expect(page.getByText("No follow-ups due today.")).toBeHidden();
  await expect(page.getByText(/Showing 1–\d+ of \d+/)).toBeVisible();
});
