import { expect, test, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

const newPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

async function createCandidate(page: Page, name: string) {
  const created = await page.request.post(`${API_URL}/candidates`, { data: { name, phone: newPhone() }, headers: WRITE_HEADERS });
  expect(created.ok(), `create ${name}`).toBe(true);
}

/** Opens ⌘K; the key press is retried because the shortcut only works once the page has hydrated. */
async function openPalette(page: Page) {
  const input = page.getByPlaceholder("Search modules or candidates…");
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return page.getByRole("dialog", { name: "Jump to" });
}

test("⌘K lists a candidate by part of the name, opens the sheet, and a Recruiter only finds their own (T-769)", async ({ page }) => {
  const runId = Date.now().toString(36);
  const own = `Deepa Mine ${runId}`;
  const others = `Deepa Theirs ${runId}`;
  await signInAs(page, "BOSS");
  await createCandidate(page, others);
  await signInAs(page, "RECRUITER");
  await createCandidate(page, own);

  await page.goto("/dashboard");
  const palette = await openPalette(page);
  const input = palette.getByPlaceholder("Search modules or candidates…");

  // The part of the name that both candidates share: the Recruiter gets one of them.
  await input.fill(`Deepa M`);
  await expect(palette.getByRole("option", { name: new RegExp(own) })).toBeVisible();
  await expect(palette.getByRole("option", { name: new RegExp(others) })).toHaveCount(0);
  await input.fill(`Deepa Theirs ${runId}`);
  await expect(palette.getByText("No module or candidate found.")).toBeVisible();

  await input.fill(own);
  await palette.getByRole("option", { name: new RegExp(own) }).click();
  await expect(page).toHaveURL(/\/candidates\?candidate=/);
  await expect(page.getByRole("dialog").getByText(own)).toBeVisible();

  // Searching again from the Candidates page opens the next candidate over the open page.
  await page.keyboard.press("Escape");
  await openPalette(page);
  await page.getByPlaceholder("Search modules or candidates…").fill(own);
  await page.getByRole("option", { name: new RegExp(own) }).click();
  await expect(page.getByRole("dialog").getByText(own)).toBeVisible();
});

test("the Owner finds a candidate in ⌘K by phone", async ({ page }) => {
  const name = `Deepa Phone ${Date.now().toString(36)}`;
  const phone = newPhone();
  await signInAs(page, "BOSS");
  const created = await page.request.post(`${API_URL}/candidates`, { data: { name, phone }, headers: WRITE_HEADERS });
  expect(created.ok(), "create the candidate").toBe(true);

  await page.goto("/dashboard");
  await openPalette(page);
  await page.getByPlaceholder("Search modules or candidates…").fill(phone);
  await expect(page.getByRole("option", { name: new RegExp(name) })).toBeVisible();
});
