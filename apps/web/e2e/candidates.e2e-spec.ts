import { expect, test, type Page } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

test("a Recruiter adds an interested candidate through the form and finds them by search", async ({ page }) => {
  const run = Date.now().toString(36);
  const name = `Deepa Sharma ${run}`;
  // A valid Indian mobile number that no other run uses: 6-9 then nine digits.
  const phone = `9${String(Date.now()).slice(-9)}`;
  await signInAs(page, "RECRUITER");
  await page.goto("/candidates");

  const sheet = page.getByRole("dialog", { name: "Add candidate" });
  // The click is retried: before the page hydrates it opens nothing.
  await expect(async () => {
    await page.getByRole("button", { name: "Add candidate" }).first().click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await sheet.getByLabel("Full name").fill(name);
  await sheet.getByLabel("Mobile number").fill(phone);
  await sheet.getByLabel("Current location").fill("Pune");
  await sheet.getByRole("button", { name: "Add candidate" }).click();

  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await expect(sheet).toBeHidden();

  await page.getByRole("textbox", { name: "Search candidates" }).fill(name);
  await page.getByRole("textbox", { name: "Search candidates" }).press("Enter");
  await expect(page).toHaveURL(/[?&]q=/);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Pune");
  await expect(row.locator(".font-mono")).toHaveText(/^CAND-\d{4,}$/);
});

// Merge tab of the candidate sheet (T-841, T-1290, T-1320): Owner and Manager merge a duplicate in, only the Owner takes a merge back.

type Made = { id: string; code: number; name: string };
const codeOf = (c: Made) => `CAND-${String(c.code).padStart(4, "0")}`;

/** A candidate through the API as the signed-in person; a name unique to this run and a phone no other run uses. */
async function makeCandidate(page: Page, name: string): Promise<Made> {
  const phone = `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;
  const response = await page.request.post(`${API_URL}/candidates`, { data: { name, phone }, headers: WRITE_HEADERS });
  expect(response.ok(), `add ${name}: ${await response.text()}`).toBe(true);
  return (await response.json()) as Made;
}

/** Opens the survivor's sheet on its Merge tab. */
async function openMergeTab(page: Page, survivor: Made) {
  await page.goto(`/candidates?candidate=${survivor.id}`);
  const sheet = page.getByRole("dialog", { name: survivor.name });
  await sheet.getByRole("tab", { name: "Merge" }).click();
  return sheet;
}

/** Merges the duplicate into the survivor through the tab's form and its confirm. */
async function mergeInBrowser(page: Page, survivor: Made, duplicate: Made, reason: string) {
  const sheet = await openMergeTab(page, survivor);
  await sheet.getByRole("searchbox", { name: "Duplicate record" }).fill(duplicate.name);
  await sheet.getByRole("button", { name: new RegExp(duplicate.name) }).click();
  await expect(sheet).toContainText(`${duplicate.name} (${codeOf(duplicate)}) would move here`);
  await sheet.getByLabel("Reason").fill(reason);
  await sheet.getByRole("button", { name: "Merge…" }).click();
  await page.getByRole("dialog", { name: `Merge ${duplicate.name} into ${survivor.name}?` }).getByRole("button", { name: "Merge records" }).click();
  await expect(page.getByText(`${duplicate.name} merged into ${survivor.name}.`)).toBeVisible();
  return sheet;
}

test("the Owner merges a duplicate in, then undoes the merge with a reason and sees it Undone", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36);
  await signInAs(page, "BOSS");
  const survivor = await makeCandidate(page, `Deepa Merge Keep ${run}`);
  const duplicate = await makeCandidate(page, `Deepa Merge Dup ${run}`);

  const sheet = await mergeInBrowser(page, survivor, duplicate, "Same person, registered twice.");
  const row = sheet.getByRole("listitem").filter({ hasText: `${duplicate.name} (${codeOf(duplicate)}) merged in` });
  await expect(row).toContainText("Same person, registered twice.");
  await expect(row).not.toContainText("Undone");

  // The Owner takes it back: the dialog asks for a reason, and Undo stays off until there is one.
  await row.getByRole("button", { name: `Undo the merge of ${duplicate.name} into ${survivor.name}` }).click();
  const dialog = page.getByRole("dialog", { name: `Undo the merge of ${duplicate.name} into ${survivor.name}?` });
  const confirm = dialog.getByRole("button", { name: "Undo merge", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Reason").fill("Two different people after all.");
  await confirm.click();
  await expect(page.getByText(`Merge of ${duplicate.name} into ${survivor.name} undone.`)).toBeVisible();
  await expect(dialog).toBeHidden();

  // The row now reads Undone with who and why, and no button is left on it.
  await expect(row).toContainText("Undone");
  await expect(row).toContainText("Two different people after all.");
  await expect(row.getByRole("button", { name: /Undo the merge/ })).toHaveCount(0);

  // The duplicate is back: the API no longer has it archived.
  const back = await page.request.get(`${API_URL}/candidates/${duplicate.id}`);
  expect(((await back.json()) as { archivedAt: string | null }).archivedAt).toBeNull();
  expect(errors).toEqual([]);
});

test("an undo is refused in the dialog with the API's sentence when a record changed after the merge", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36);
  await signInAs(page, "BOSS");
  const survivor = await makeCandidate(page, `Deepa Merge Keep ${run}`);
  const duplicate = await makeCandidate(page, `Deepa Merge Dup ${run}`);
  const merged = await page.request.post(`${API_URL}/candidates/${survivor.id}/merge`, {
    data: { loserId: duplicate.id, reason: "Same person." },
    headers: WRITE_HEADERS,
  });
  expect(merged.ok(), `merge: ${await merged.text()}`).toBe(true);

  // The survivor is edited after the merge, so the merge no longer undoes cleanly.
  const edited = await page.request.patch(`${API_URL}/candidates/${survivor.id}`, { data: { currentLocation: "Pune" }, headers: WRITE_HEADERS });
  expect(edited.ok(), `edit: ${await edited.text()}`).toBe(true);

  const sheet = await openMergeTab(page, survivor);
  const row = sheet.getByRole("listitem").filter({ hasText: `${duplicate.name} (${codeOf(duplicate)}) merged in` });
  await row.getByRole("button", { name: `Undo the merge of ${duplicate.name} into ${survivor.name}` }).click();
  const dialog = page.getByRole("dialog", { name: `Undo the merge of ${duplicate.name} into ${survivor.name}?` });
  await dialog.getByLabel("Reason").fill("Trying anyway.");
  await dialog.getByRole("button", { name: "Undo merge", exact: true }).click();

  // The refusal stays in the dialog, the reason is kept, and the merge is still standing.
  await expect(dialog).toContainText(`${codeOf(survivor)} was changed after the merge, so it cannot be undone.`);
  await expect(dialog.getByLabel("Reason")).toHaveValue("Trying anyway.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(row).not.toContainText("Undone");
  await expect(row.getByRole("button", { name: /Undo the merge/ })).toBeVisible();
  // The browser logs the handled 409 as a console error; anything else would still fail.
  expect(errors.filter(handled(409))).toEqual([]);
});

test("a Manager merges a duplicate in but sees no Undo merge, and the API refuses the undo", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36);
  await signInAs(page, "MANAGER");
  const survivor = await makeCandidate(page, `Deepa Merge Keep ${run}`);
  const duplicate = await makeCandidate(page, `Deepa Merge Dup ${run}`);

  const sheet = await mergeInBrowser(page, survivor, duplicate, "Same person, registered twice.");
  const row = sheet.getByRole("listitem").filter({ hasText: `${duplicate.name} (${codeOf(duplicate)}) merged in` });
  await expect(row).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Undo/ })).toHaveCount(0);

  // Hiding the button is not the boundary: the API answers 403 to a Manager.
  const merges = (await (await page.request.get(`${API_URL}/candidates/${survivor.id}/merges`)).json()) as { items: { id: string }[] };
  const refused = await page.request.post(`${API_URL}/candidates/${survivor.id}/merges/${merges.items[0].id}/undo`, { data: { reason: "No." }, headers: WRITE_HEADERS });
  expect(refused.status()).toBe(403);
  expect(errors.filter(handled(403))).toEqual([]);
});
