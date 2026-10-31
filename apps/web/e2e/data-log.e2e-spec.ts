import { DATA_LOG_STATUS_LABEL, LEAD_SOURCE_LABEL } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `8${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

test("a Team Lead adds, edits and archives a data log row; a duplicate phone is refused beside the field (T-795)", async ({ page }) => {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const name = `Deepa Log ${run}`;
  const phone = randomPhone();
  await signInAs(page, "TL");
  await page.goto("/leads/data-log");
  await expect(page.getByRole("heading", { name: "Data log" })).toBeVisible();

  // A submit with no source is refused in the form.
  await page.getByRole("button", { name: "Add to data log" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add to data log" });
  await sheet.getByLabel("Full name").fill(name);
  await sheet.getByLabel("Mobile number").fill(phone);
  await sheet.getByRole("button", { name: "Add to data log" }).click();
  await expect(sheet.getByText("Choose where the person came from.")).toBeVisible();

  await sheet.getByRole("combobox", { name: /Source/ }).click();
  await page.getByRole("option", { name: LEAD_SOURCE_LABEL.APNA }).click();
  await sheet.getByLabel("Next follow-up").fill("2026-12-05");
  await sheet.getByLabel("Remark").fill("Call after 5 pm");
  await sheet.getByRole("button", { name: "Add to data log" }).click();
  await expect(sheet).toBeHidden();

  // The new row shows its defaults, then an edit changes the status and the remark.
  await page.goto(`/leads/data-log?q=${encodeURIComponent(name)}`);
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row.getByText(DATA_LOG_STATUS_LABEL.NEW, { exact: true })).toBeVisible();
  await expect(row.getByText("5 Dec 2026")).toBeVisible();
  await expect(row.getByText("Call after 5 pm")).toBeVisible();
  await row.getByRole("button", { name: `Edit ${name}` }).click();
  const edit = page.getByRole("dialog", { name: "Edit row" });
  await edit.getByRole("combobox", { name: /Status/ }).click();
  await page.getByRole("option", { name: DATA_LOG_STATUS_LABEL.CALLBACK }).click();
  await edit.getByLabel("Remark").fill("Asked for a callback on Monday");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(row.getByText(DATA_LOG_STATUS_LABEL.CALLBACK, { exact: true })).toBeVisible();
  await expect(row.getByText("Asked for a callback on Monday")).toBeVisible();

  // The same phone again is the API's sentence next to the field.
  await page.getByRole("button", { name: "Add to data log" }).first().click();
  const again = page.getByRole("dialog", { name: "Add to data log" });
  await again.getByLabel("Full name").fill(`${name} again`);
  await again.getByLabel("Mobile number").fill(phone);
  await again.getByRole("combobox", { name: /Source/ }).click();
  await page.getByRole("option", { name: LEAD_SOURCE_LABEL.NAUKRI }).click();
  await again.getByRole("button", { name: "Add to data log" }).click();
  await expect(again.getByText("Your data log already has this phone number.")).toBeVisible();
  await again.getByRole("button", { name: "Cancel" }).click();

  // Archive hides the row.
  await row.getByRole("button", { name: `Archive ${name}` }).click();
  await page.getByRole("button", { name: "Archive row" }).click();
  await expect(page.getByText(`${name} archived.`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);
});

test("a Manager reads their Team Lead's rows with no add, edit or archive; a Recruiter gets No access (T-795)", async ({ page, browser }) => {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const name = `Deepa Team ${run}`;

  // The Team Lead's row, written through the page as the Team Lead.
  const tlPage = await (await browser.newContext()).newPage();
  await signInAs(tlPage, "TL");
  await tlPage.goto("/leads/data-log");
  await tlPage.getByRole("button", { name: "Add to data log" }).first().click();
  const sheet = tlPage.getByRole("dialog", { name: "Add to data log" });
  await sheet.getByLabel("Full name").fill(name);
  await sheet.getByLabel("Mobile number").fill(randomPhone());
  await sheet.getByRole("combobox", { name: /Source/ }).click();
  await tlPage.getByRole("option", { name: LEAD_SOURCE_LABEL.REFERRAL }).click();
  await sheet.getByRole("button", { name: "Add to data log" }).click();
  await expect(sheet).toBeHidden();

  // The Manager of that Team Lead sees it, read-only, with the Team Lead's name.
  await signInAs(page, "MANAGER");
  await page.goto(`/leads/data-log?q=${encodeURIComponent(name)}`);
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toBeVisible();
  await expect(row.getByText("Deepa (Team Lead)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to data log" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Edit ${name}` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Archive ${name}` })).toHaveCount(0);

  // A Recruiter cannot open Leads, so not the data log either.
  const recruiter = await (await browser.newContext()).newPage();
  await signInAs(recruiter, "RECRUITER");
  await recruiter.goto("/leads/data-log");
  await expect(recruiter.getByText("No access")).toBeVisible();
});
