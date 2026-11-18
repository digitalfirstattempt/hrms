import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs, userFor } from "./users";
import { AGENCY_IDENTITY, giveVendorLoginAndAccept, vendorPage } from "./vendor-fixture";

test("a Manager adds a vendor through the form and finds it in the list", async ({ page }) => {
  const name = `Deepa Staffing ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  await page.goto("/vendors");

  await page.getByRole("button", { name: "Add vendor" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add vendor" });
  await sheet.getByLabel("Agency name").fill(name);
  await sheet.getByRole("textbox", { name: "City" }).fill("Pune");
  await sheet.getByLabel("Contact person").fill("Deepa");
  await sheet.getByLabel("Phone").fill("+91 98765 43210");
  for (const next of [2, 3, 4]) {
    await sheet.getByRole("button", { name: "Next" }).click();
    await expect(sheet.getByText(`Step ${next} of 4`)).toBeVisible();
  }
  await expect(sheet.getByRole("heading", { name: "Review and add" })).toBeFocused();
  const summary = sheet.locator("dl");
  await expect(summary).toContainText(name);
  await expect(summary).toContainText("Pune");
  await expect(summary).toContainText("Deepa, +91 98765 43210");
  await sheet.getByRole("button", { name: "Add vendor" }).click();

  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await expect(sheet).toBeHidden();

  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: "Search vendors" }).fill(name);
  await page.getByRole("textbox", { name: "Search vendors" }).press("Enter");
  await expect(page).toHaveURL(/[?&]q=/);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Pune");
  await expect(row).toContainText("9876543210");
  await expect(row.locator(".font-mono")).toHaveText(/^VEN-\d{4,}$/);
});

test("an Owner picks the manager on the Review step and a stray close asks before discarding", async ({ page }) => {
  const name = `Deepa Owner Pick ${Date.now().toString(36)}`;
  const manager = userFor("MANAGER").name;
  await signInAs(page, "BOSS");
  await page.goto("/vendors");
  await page.getByRole("button", { name: "Add vendor" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add vendor" });

  // Escape with typed input asks first; "Cancel" keeps the form and what was typed.
  await sheet.getByLabel("Agency name").fill(name);
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("dialog", { name: "Discard this vendor?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet.getByLabel("Agency name")).toHaveValue(name);

  await sheet.getByRole("textbox", { name: "City" }).fill("Pune");
  await sheet.getByLabel("Contact person").fill("Deepa");
  await sheet.getByLabel("Phone").fill("9876543210");
  for (let i = 0; i < 3; i++) await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("combobox", { name: "Manager" }).click();
  await page.getByRole("option", { name: manager }).first().click();
  await sheet.getByRole("button", { name: "Add vendor" }).click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: "Search vendors" }).fill(name);
  await page.getByRole("textbox", { name: "Search vendors" }).press("Enter");
  await expect(page.getByRole("row").filter({ hasText: name })).toContainText(manager);

  // Discard really closes.
  await page.getByRole("button", { name: "Add vendor" }).first().click();
  await page.getByLabel("Agency name").fill("Deepa draft");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Discard this vendor?" }).getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("dialog", { name: "Add vendor" })).toBeHidden();
});

test("the add-vendor wizard stops on a missing field, keeps values on Back, and returns to the step the API refuses", async ({ page }) => {
  await signInAs(page, "MANAGER");
  await page.goto("/vendors");
  await page.getByRole("button", { name: "Add vendor" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add vendor" });
  const progress = sheet.getByRole("list", { name: "Add vendor progress" });
  await expect(progress.locator("[aria-current=step]")).toContainText("Agency");

  // Nothing filled: Next stays on step 1 and names every missing field.
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Enter the agency name.")).toBeVisible();
  await expect(sheet.getByText("Enter the phone number.")).toBeVisible();
  await expect(sheet.getByLabel("Agency name")).toBeFocused();
  await expect(sheet.getByText("Step 1 of 4")).toBeVisible();

  // A phone that is not an Indian mobile number is refused on the step itself (D-650).
  await sheet.getByLabel("Agency name").fill(`Deepa Staffing ${Date.now().toString(36)}`);
  await sheet.getByRole("textbox", { name: "City" }).fill("Pune");
  await sheet.getByLabel("Contact person").fill("Deepa");
  await sheet.getByLabel("Phone").fill("12345");
  await sheet.getByLabel("Phone").press("Enter");
  await expect(sheet.getByText("Step 1 of 4")).toBeVisible();
  await expect(sheet.getByText("Enter a 10-digit mobile number, with or without +91.")).toBeVisible();

  // A bad email passes the step check (formats stay with the API); Enter acts as Next; the API refuses it at the end
  // and the wizard goes back to step 1.
  await sheet.getByLabel("Phone").fill(`9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`);
  await sheet.getByLabel("Email").fill("not-an-email");
  await sheet.getByLabel("Phone").press("Enter");
  await expect(sheet.getByText("Step 2 of 4")).toBeVisible();
  await sheet.getByRole("button", { name: "Back" }).click();
  await expect(sheet.getByRole("textbox", { name: "City" })).toHaveValue("Pune");
  await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("button", { name: "Add vendor" }).click();
  await expect(sheet.getByText("Step 1 of 4")).toBeVisible();
  await expect(sheet.getByText("Enter a valid email address.")).toBeVisible();
  await expect(sheet.getByLabel("Email")).toBeFocused();
});

test("the performance page lists a new vendor with zero counts, and a TL has no access", async ({ page }) => {
  const name = `Deepa Staffing ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  const created = await page.request.post(`${API_URL}/vendors`, {
    data: { name, city: "Pune", contactName: "Deepa", contactPhone: "9876543210" },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add vendor").toBe(true);

  await page.goto("/vendors");
  const views = page.getByRole("navigation", { name: "Vendors views" });
  await views.getByRole("link", { name: "Performance" }).click();
  await expect(page).toHaveURL(/\/vendors\/performance$/);
  await expect(page.getByRole("heading", { name: "Vendor performance" })).toBeVisible();
  await page.getByRole("textbox", { name: "Search vendors" }).fill(name);
  await page.getByRole("textbox", { name: "Search vendors" }).press("Enter");
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  // Nothing shared or supplied yet: seven counts of 0 for a Manager (jobs shared and accepted, supplied, submitted,
  // shortlisted, selected, placed), no success rate and no time to submit.
  await expect(row.getByRole("cell", { name: "0", exact: true })).toHaveCount(7);
  await expect(row.getByRole("cell", { name: "—", exact: true })).toHaveCount(2);

  await page.getByText("How these numbers are counted").click();
  await expect(page.getByText("Average days from a candidate being supplied")).toBeVisible();
  await views.getByRole("link", { name: "Vendors" }).click();
  await expect(page).toHaveURL(/\/vendors$/);

  await signInAs(page, "TL");
  await page.goto("/vendors/performance");
  await expect(page.getByText("No access")).toBeVisible();
});

test("the performance page sorts by a number on the server, shows the totals row and takes supply dates", async ({ page }) => {
  const tag = `Deepa Perf ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  for (const name of [`${tag} A`, `${tag} B`]) {
    const created = await page.request.post(`${API_URL}/vendors`, {
      data: { name, city: "Pune", contactName: "Deepa", contactPhone: "9876543210" },
      headers: WRITE_HEADERS,
    });
    expect(created.ok(), "add vendor").toBe(true);
  }

  await page.goto(`/vendors/performance?q=${encodeURIComponent(tag)}`);
  const footer = page.locator("tfoot");
  await expect(footer).toContainText("Total");
  await expect(footer).toContainText("2 vendors, every page");

  const supplied = page.getByRole("columnheader", { name: "Supplied" }).first();
  await expect(supplied).toHaveAttribute("aria-sort", "none");
  await page.getByRole("button", { name: "Supplied", exact: true }).click();
  await expect(page).toHaveURL(/[?&]sort=-supplied/);
  await expect(supplied).toHaveAttribute("aria-sort", "descending");
  await page.getByRole("button", { name: "Supplied", exact: true }).click();
  await expect(page).toHaveURL(/[?&]sort=supplied/);
  await expect(supplied).toHaveAttribute("aria-sort", "ascending");

  // Each date lands in the URL before the next is set, as a person picking two dates would.
  await page.getByLabel("Supplied from").fill("2026-01-01");
  await expect(page).toHaveURL(/[?&]from=2026-01-01/);
  await page.getByLabel("Supplied to").fill("2026-01-31");
  await expect(page).toHaveURL(/[?&]from=2026-01-01.*&to=2026-01-31/);
  await expect(page.getByRole("row").filter({ hasText: `${tag} A` })).toHaveCount(1);
  await expect(footer).toContainText("2 vendors, every page");
});

test("a Manager uploads the signed agreement and sets the replacement period; Accounts can download but not upload", async ({ page }) => {
  const name = `Deepa Staffing ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  const created = await page.request.post(`${API_URL}/vendors`, {
    data: { name, city: "Pune", contactName: "Deepa", contactPhone: "9876543210" },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add vendor").toBe(true);

  const openVendor = async () => {
    await page.goto(`/vendors?q=${encodeURIComponent(name)}`);
    await page.getByRole("button", { name }).click();
    return page.getByRole("dialog", { name });
  };

  let sheet = await openVendor();
  await expect(sheet.getByText("No signed agreement yet.")).toBeVisible();
  // Anything but a PDF is refused before it is sent.
  await sheet.getByLabel("Signed agreement file").setInputFiles({ name: "Deepa agreement.docx", mimeType: "application/msword", buffer: Buffer.from("Deepa") });
  await expect(sheet.getByText("The agreement must be a PDF file.")).toBeVisible();
  await sheet.getByLabel("Signed agreement file").setInputFiles({ name: "Deepa agreement.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nDeepa signed agreement\n%%EOF\n") });
  await expect(sheet.getByText("Deepa agreement.pdf", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Replace agreement" })).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), sheet.getByRole("button", { name: "Download" }).click()]);
  expect(download.suggestedFilename()).toBe("Deepa agreement.pdf");

  await sheet.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Edit vendor" });
  await form.getByLabel("Replacement period (days)").fill("45");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(`${name} updated.`)).toBeVisible();
  sheet = page.getByRole("dialog", { name });
  await expect(sheet.getByText("45 days after joining")).toBeVisible();

  await signInAs(page, "ACCOUNTS");
  sheet = await openVendor();
  await expect(sheet.getByText("Deepa agreement.pdf", { exact: true })).toBeVisible();
  await expect(sheet.getByText("45 days after joining")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Download" })).toBeVisible();
  await expect(sheet.getByLabel("Signed agreement file")).toHaveCount(0);
});

test("Accounts reads vendors but sees no add button", async ({ page }) => {
  await signInAs(page, "ACCOUNTS");
  await page.goto("/vendors");
  await expect(page.getByRole("heading", { name: "Vendors" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add vendor" })).toHaveCount(0);
});

test("a Manager sets payout terms in the vendor form, sees them in the list and the sheet, and a missing amount shows next to the field", async ({ page }) => {
  const name = `Deepa Payout ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  await page.goto("/vendors");

  await page.getByRole("button", { name: "Add vendor" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add vendor" });
  await sheet.getByLabel("Agency name").fill(name);
  await sheet.getByRole("textbox", { name: "City" }).fill("Pune");
  await sheet.getByLabel("Contact person").fill("Deepa");
  await sheet.getByLabel("Phone").fill("+91 98765 43210");

  await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();

  // A flat payout with no amount stops the step, and the sentence shows by the amount field.
  await sheet.getByRole("combobox", { name: "How the vendor is paid" }).click();
  await page.getByRole("option", { name: "Flat amount" }).click();
  await sheet.getByLabel("Due after joining (days)").fill("30");
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Enter the flat amount.")).toBeVisible();
  await expect(sheet.getByText("Step 3 of 4")).toBeVisible();

  // Switching to a percentage starts with an empty field, not the old text.
  await sheet.getByRole("combobox", { name: "How the vendor is paid" }).click();
  await page.getByRole("option", { name: "Percent of CTC" }).click();
  await expect(sheet.getByLabel("Percentage of CTC (%)")).toHaveValue("");
  await sheet.getByLabel("Percentage of CTC (%)").fill("8.33");
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("8.33% of CTC, due 30 days after joining")).toBeVisible();
  await sheet.getByRole("button", { name: "Add vendor" }).click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await expect(sheet).toBeHidden();

  // The sheet that opens after the save words the terms and has an empty Payouts section.
  const detail = page.getByRole("dialog");
  await expect(detail.getByText("8.33% of CTC, due 30 days after joining", { exact: true })).toBeVisible();
  await expect(detail.getByText("No payouts yet.")).toBeVisible();

  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("textbox", { name: "Search vendors" }).fill(name);
  await page.getByRole("textbox", { name: "Search vendors" }).press("Enter");
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("8.33% of CTC, due 30 days after joining");
});

test("a half-filled add-vendor wizard is saved as a draft and resumed from the Drafts list and from its link", async ({ page }) => {
  const name = `Deepa Draft ${Date.now().toString(36)}`;
  await signInAs(page, "MANAGER");
  await page.goto("/vendors");
  await page.getByRole("button", { name: "Add vendor" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add vendor" });
  await sheet.getByLabel("Agency name").fill(name);
  await sheet.getByRole("textbox", { name: "City" }).fill("Pune");
  await sheet.getByLabel("Phone").fill("98765");
  await sheet.getByRole("button", { name: "Save draft" }).click();
  await expect(sheet.getByRole("group", { name: "Saved draft" })).toBeVisible();

  // The link carries a token only; opening it in the same session restores the text and drops the token from the address.
  await sheet.getByRole("button", { name: "Copy resume link" }).click();
  const link = await sheet.getByRole("textbox", { name: "Resume link" }).inputValue();
  expect(link).toMatch(/\/vendors#resume=[A-Za-z0-9_-]{43}$/);
  expect(link).not.toContain(encodeURIComponent(name));
  await page.goto(link);
  const resumed = page.getByRole("dialog", { name: "Add vendor" });
  await expect(resumed.getByLabel("Agency name")).toHaveValue(name);
  await expect(resumed.getByLabel("Phone")).toHaveValue("98765");
  await expect(page).not.toHaveURL(/resume=/);
  expect(new URL(page.url()).hash).toBe("");

  // The same draft is in the Drafts list and can be discarded; its link then stops working.
  await resumed.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("dialog", { name: "Discard this draft?" }).getByRole("button", { name: "Discard draft" }).click();
  await expect(resumed).toBeHidden();
  await page.goto(link);
  await expect(page.getByRole("dialog", { name: "Add vendor" })).toHaveCount(0);
  await page.getByRole("button", { name: "Drafts" }).click();
  await expect(page.getByRole("dialog", { name: "Saved drafts" }).getByText(name)).toHaveCount(0);
});

test("the onboarding tracker shows a new vendor as Submitted, its timeline, a draft as Draft, and a TL has no access", async ({ page }) => {
  const errors = consoleErrors(page);
  const run = Date.now().toString(36);
  const name = `Deepa Tracker ${run}`;
  const draftName = `Deepa Tracker Draft ${run}`;
  await signInAs(page, "MANAGER");
  const created = await page.request.post(`${API_URL}/vendors`, {
    data: { name, city: "Pune", contactName: "Deepa", contactPhone: "9876543210" },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add vendor").toBe(true);
  const draft = await page.request.post(`${API_URL}/vendors/drafts`, { data: { data: { name: draftName, city: "Kochi" }, step: 0 }, headers: WRITE_HEADERS });
  expect(draft.ok(), "save draft").toBe(true);

  await page.goto("/vendors");
  const views = page.getByRole("navigation", { name: "Vendors views" });
  await views.getByRole("link", { name: "Onboarding" }).click();
  await expect(page).toHaveURL(/\/vendors\/onboarding$/);
  await expect(page.getByRole("heading", { name: "Vendor onboarding" })).toBeVisible();

  await page.getByRole("textbox", { name: "Search vendor onboarding" }).fill(name);
  await page.getByRole("textbox", { name: "Search vendor onboarding" }).press("Enter");
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Submitted");
  await expect(page.getByRole("button", { name: /^Submitted \d+$/ })).toHaveAttribute("aria-pressed", "false");

  await row.getByRole("button", { name: `Open onboarding of ${name}` }).click();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet.getByText("Waiting for staff to start the review.")).toBeVisible();
  await expect(sheet.getByText("Submitted for review")).toBeVisible();
  await expect(sheet.getByText("Step 2 of 4: Submitted")).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();

  await page.getByRole("textbox", { name: "Search vendor onboarding" }).fill(draftName);
  await page.getByRole("textbox", { name: "Search vendor onboarding" }).press("Enter");
  // Wait for the counts of the new search before picking the state, or the click can land on the old search's chips.
  await page.getByRole("button", { name: "Draft 1" }).click();
  await expect(page).toHaveURL(/state=DRAFT/);
  const draftRow = page.getByRole("row").filter({ hasText: draftName });
  await expect(draftRow).toHaveCount(1);
  await expect(draftRow).toContainText("Not a vendor yet");
  expect(errors).toEqual([]);

  await signInAs(page, "TL");
  await page.goto("/vendors/onboarding");
  await expect(page.getByText("No access")).toBeVisible();
});

/** A vendor added through the API by the session on `page`, with a name no other run uses. */
async function addVendor(page: Page, label: string) {
  const name = `Deepa ${label} ${randomUUID().slice(0, 8)}`;
  const created = await page.request.post(`${API_URL}/vendors`, {
    data: { name, city: "Pune", contactName: "Deepa", contactPhone: `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}` },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add vendor").toBe(true);
  const { id } = (await created.json()) as { id: string };
  return { id, name };
}

/** A vendor added with `addVendor` and given a portal login, so a spec can sign it in with `vendorPage`. */
async function addVendorWithLogin(page: Page, label: string) {
  const vendor = await addVendor(page, label);
  const email = `deepa.${randomUUID().slice(0, 8)}@agency.test`;
  // The vendor accepts the agreement in force itself (D-1718), so the portal opens on its home, not the agreement.
  await giveVendorLoginAndAccept(page, vendor.id, email);
  return { ...vendor, email };
}

const PDF = Buffer.from("%PDF-1.7\nDeepa document\n%%EOF\n");

/** Opens the vendor's detail sheet from the list, found by name. */
async function openVendorSheet(page: Page, name: string) {
  await page.goto(`/vendors?q=${encodeURIComponent(name)}`);
  await page.getByRole("button", { name }).click();
  return page.getByRole("dialog", { name });
}

/** A day `days` from today as YYYY-MM-DD, far enough from today that India versus UTC never changes which side of today it falls on. */
function dayFromToday(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

test("a Manager adds agreement versions, sees In force and Upcoming, voids the upcoming one; Accounts sees no buttons", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "MANAGER");
  const vendor = await addVendor(page, "Agreement");
  let sheet = await openVendorSheet(page, vendor.name);
  const section = sheet.getByRole("region", { name: "Commercial agreement" });
  await expect(section.getByText("No agreement versions yet.")).toBeVisible();

  // Version 1 starts in the past, so it is the one in force.
  await section.getByRole("button", { name: "Add version" }).click();
  let dialog = page.getByRole("dialog", { name: "Add agreement version" });
  await dialog.getByLabel("Starts on").fill(dayFromToday(-30));
  await dialog.getByLabel("Percentage of CTC (%)").fill("8.33");
  await dialog.getByLabel("Due after joining (days)").fill("30");
  await dialog.getByLabel("Replacement period (days)").fill("45");
  await dialog.getByRole("button", { name: "Add version" }).click();
  await expect(page.getByText(`Version 1 added for ${vendor.name}.`)).toBeVisible();
  await expect(dialog).toBeHidden();
  const first = section.getByRole("listitem").filter({ hasText: "Version 1" });
  await expect(first).toContainText("In force");
  await expect(first).toContainText("8.33% of CTC, due 30 days after joining");
  await expect(first).toContainText("replacement period 45 days");
  // A version that has started cannot be voided.
  await expect(first.getByRole("button", { name: "Void" })).toHaveCount(0);

  // A start day on or before the latest version's is refused with the API's sentence beside the field.
  await section.getByRole("button", { name: "Add version" }).click();
  dialog = page.getByRole("dialog", { name: "Add agreement version" });
  await dialog.getByLabel("Starts on").fill(dayFromToday(-30));
  await dialog.getByLabel("Percentage of CTC (%)").fill("9");
  await dialog.getByLabel("Due after joining (days)").fill("30");
  await dialog.getByRole("button", { name: "Add version" }).click();
  await expect(dialog.getByText(/The start day must be after the start day of the latest version/)).toBeVisible();

  // Version 2 starts in the future, as a flat amount: Upcoming, and the one in force stays version 1.
  await dialog.getByRole("combobox", { name: "How the vendor is paid" }).click();
  await page.getByRole("option", { name: "Flat amount" }).click();
  await dialog.getByLabel("Starts on").fill(dayFromToday(60));
  await dialog.getByLabel("Flat amount (₹)").fill("50000");
  await dialog.getByLabel("Due after joining (days)").fill("15");
  await dialog.getByRole("button", { name: "Add version" }).click();
  await expect(page.getByText(`Version 2 added for ${vendor.name}.`)).toBeVisible();
  const second = section.getByRole("listitem").filter({ hasText: "Version 2" });
  await expect(second).toContainText("Upcoming");
  await expect(second).toContainText("₹50,000 flat, due 15 days after joining");
  await expect(first).toContainText("In force");
  await expect(first).not.toContainText("Upcoming");

  // Void asks for a reason, then the version is Voided with who and why, and version 1 is still in force.
  await second.getByRole("button", { name: "Void" }).click();
  const voidDialog = page.getByRole("dialog", { name: "Void version 2?" });
  await voidDialog.getByRole("button", { name: "Void version" }).click();
  await expect(voidDialog.getByText("Give a reason.")).toBeVisible();
  await voidDialog.getByLabel("Reason").fill("Signed with the wrong amount");
  await voidDialog.getByRole("button", { name: "Void version" }).click();
  await expect(page.getByText("Version 2 voided.")).toBeVisible();
  await expect(voidDialog).toBeHidden();
  await expect(second).toContainText("Voided");
  await expect(second).toContainText("Signed with the wrong amount");
  await expect(second.getByRole("button", { name: "Void" })).toHaveCount(0);
  await expect(first).toContainText("In force");

  // Accounts reads the same versions and has neither Add version nor Void.
  await signInAs(page, "ACCOUNTS");
  sheet = await openVendorSheet(page, vendor.name);
  const readOnly = sheet.getByRole("region", { name: "Commercial agreement" });
  await expect(readOnly.getByRole("listitem").filter({ hasText: "Version 1" })).toContainText("In force");
  await expect(readOnly.getByRole("listitem").filter({ hasText: "Version 2" })).toContainText("Voided");
  await expect(readOnly.getByRole("button", { name: "Add version" })).toHaveCount(0);
  await expect(readOnly.getByRole("button", { name: "Void" })).toHaveCount(0);
  expect(errors.filter(handled(400))).toEqual([]);
});

test("staff add a vendor, fill its details, verify the steps, approve it and reveal a value; the vendor sees its status; Accounts is read-only", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  const tag = randomUUID().slice(0, 8);
  const name = `Deepa Review ${tag}`;
  await signInAs(page, "MANAGER");
  await page.goto("/vendors");
  await page.getByRole("button", { name: "Add vendor" }).first().click();
  const form = page.getByRole("dialog", { name: "Add vendor" });
  await form.getByLabel("Agency name").fill(name);
  await form.getByRole("textbox", { name: "City" }).fill("Pune");
  await form.getByLabel("Contact person").fill("Deepa");
  await form.getByLabel("Phone").fill(`9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`);
  for (let i = 0; i < 3; i++) await form.getByRole("button", { name: "Next" }).click();
  await form.getByRole("button", { name: "Add vendor" }).click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();

  // The sheet opens on the new vendor, waiting for review, with nothing on file to verify.
  const sheet = page.getByRole("dialog", { name });
  const review = sheet.getByRole("region", { name: "Onboarding review" });
  // The three steps are the first list; the review log below it is another.
  const step = (label: string) => review.getByRole("list").first().getByRole("listitem").filter({ hasText: label });
  await expect(review.getByText("Pending review", { exact: true })).toBeVisible();
  await expect(review.getByText("Not approved yet: this vendor cannot be given jobs or put candidates forward.")).toBeVisible();
  await expect(review.getByText("Still to add: Authorized person, Aadhaar number, PAN.")).toBeVisible();
  await expect(review.getByRole("button", { name: "Verify Identity" })).toBeDisabled();
  await expect(review.getByRole("button", { name: "Approve vendor" })).toBeDisabled();

  // The vendor gets a portal login and signs in: it sees the same stage and no step result yet.
  const list = await page.request.get(`${API_URL}/vendors?q=${encodeURIComponent(name)}`);
  const { id } = ((await list.json()) as { items: { id: string }[] }).items[0]!;
  const vendor = { id, name, email: `deepa.review.${tag}@agency.test` };
  // Approval waits for the vendor's own acceptance of the agreement in force (D-1710, D-1718).
  await giveVendorLoginAndAccept(page, id, vendor.email);
  const { context, page: portal } = await vendorPage(browser, vendor);
  const status = portal.locator('[data-slot="card"]').filter({ hasText: "Your verification" });
  // The vendor is told the tracker's state (D-652): its details are in and wait for review.
  await expect(status).toContainText("Submitted");
  await expect(status.getByRole("listitem").filter({ hasText: "Identity" })).toContainText("Not checked");

  // Staff fill the details: the values are saved masked and the steps can be verified.
  const identity = sheet.getByRole("region", { name: "Identity, tax and bank details" });
  await identity.getByRole("button", { name: "Edit identity details" }).click();
  await identity.getByLabel("Authorized person", { exact: true }).fill(AGENCY_IDENTITY.authorizedPersonName);
  await identity.getByLabel("Authorized person's Aadhaar number").fill(AGENCY_IDENTITY.aadhaar);
  await identity.getByLabel("Authorized person's PAN").fill(AGENCY_IDENTITY.pan);
  await identity.getByLabel("Company PAN").fill(AGENCY_IDENTITY.companyPan);
  await identity.getByLabel("Bank account number").fill(AGENCY_IDENTITY.bankAccount);
  await identity.getByLabel("Bank name").fill(AGENCY_IDENTITY.bankName);
  await identity.getByLabel("IFSC code").fill(AGENCY_IDENTITY.ifsc);
  await identity.getByLabel("Account holder name").fill(AGENCY_IDENTITY.accountHolderName);
  await identity.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText(`Details saved for ${name}.`)).toBeVisible();
  await expect(identity.getByText("XXXX XXXX 0123")).toBeVisible();
  await expect(identity.getByText("XXXXXX234F", { exact: true })).toBeVisible();
  await expect(identity.getByText(AGENCY_IDENTITY.aadhaar)).toHaveCount(0);
  await expect(identity.getByText(AGENCY_IDENTITY.ifsc)).toBeVisible();
  await expect(review.getByText("Still to add")).toHaveCount(0);

  // Approve stays off until every step is verified; a failed step asks for a note first.
  await review.getByRole("button", { name: "Verify Identity" }).click();
  await expect(page.getByText("Identity verified.")).toBeVisible();
  await expect(step("Identity")).toContainText("Verified");
  await expect(review.getByText("In verification", { exact: true })).toBeVisible();
  await expect(review.getByRole("button", { name: "Approve vendor" })).toBeDisabled();
  await review.getByRole("button", { name: "Fail Tax details" }).click();
  const failDialog = page.getByRole("dialog", { name: "Fail this step?" });
  await failDialog.getByRole("button", { name: "Fail step" }).click();
  await expect(failDialog.getByText("Enter a note.")).toBeVisible();
  await failDialog.getByLabel("Note").fill("Company PAN does not match the registration");
  await failDialog.getByRole("button", { name: "Fail step" }).click();
  await expect(step("Tax details")).toContainText("Failed");
  await expect(step("Tax details")).toContainText("Company PAN does not match the registration");
  await expect(review.getByRole("button", { name: "Approve vendor" })).toBeDisabled();
  // The vendor sees the step result but never the note.
  await portal.reload();
  await expect(status.getByRole("listitem").filter({ hasText: "Tax details" })).toContainText("Failed");
  await expect(portal.getByText("Company PAN does not match the registration")).toHaveCount(0);

  for (const stepName of ["Tax details", "Bank details"]) {
    await review.getByRole("button", { name: `Verify ${stepName}` }).click();
    await expect(step(stepName)).toContainText("Verified");
  }
  await expect(review.getByRole("button", { name: "Approve vendor" })).toBeEnabled();
  await review.getByRole("button", { name: "Approve vendor" }).click();
  const approve = page.getByRole("dialog", { name: "Approve this vendor?" });
  await approve.getByLabel("Note (optional)").fill("Documents checked");
  await approve.getByRole("button", { name: "Approve vendor" }).click();
  await expect(approve).toBeHidden();
  await expect(review.getByText("Approved vendors can be given jobs and put candidates forward.")).toBeVisible();
  await expect(review.getByRole("button", { name: "Reopen review" })).toBeVisible();
  await expect(review.getByRole("button", { name: "Approve vendor" })).toHaveCount(0);
  await expect(review.getByText("Approved (In verification to Approved)")).toBeVisible();
  // A decided review cannot be edited.
  await expect(identity.getByRole("button", { name: "Edit identity details" })).toHaveCount(0);
  await expect(identity.getByText("The review is decided. Reopen it to change these details.")).toBeVisible();

  // Reveal shows one plain value and Hide masks it again; the other values stay masked.
  await identity.getByRole("button", { name: "Reveal Company PAN" }).click();
  await expect(identity.getByText(AGENCY_IDENTITY.companyPan, { exact: true })).toBeVisible();
  await expect(identity.getByText("XXXX XXXX 0123")).toBeVisible();
  await identity.getByRole("button", { name: "Hide Company PAN" }).click();
  await expect(identity.getByText(AGENCY_IDENTITY.companyPan, { exact: true })).toHaveCount(0);
  await expect(identity.getByText("XXXXXX234E")).toBeVisible();

  // The portal status card now says Approved with all three steps verified.
  await portal.reload();
  await expect(status).toContainText("Approved");
  await expect(status.getByRole("listitem").filter({ hasText: "Tax details" })).toContainText("Verified");
  await context.close();

  // Accounts reads the review and may reveal a PAN, but not the Aadhaar, and has no decision buttons.
  await signInAs(page, "ACCOUNTS");
  await page.goto(`/vendors?q=${encodeURIComponent(name)}`);
  await page.getByRole("button", { name }).click();
  const readOnly = page.getByRole("dialog", { name });
  const readReview = readOnly.getByRole("region", { name: "Onboarding review" });
  await expect(readReview.getByText("Approved", { exact: true })).toBeVisible();
  await expect(readReview.getByRole("button", { name: "Reopen review" })).toHaveCount(0);
  const readIdentity = readOnly.getByRole("region", { name: "Identity, tax and bank details" });
  await expect(readIdentity.getByRole("button", { name: "Reveal Company PAN" })).toBeVisible();
  await expect(readIdentity.getByRole("button", { name: "Reveal Authorized person's Aadhaar number" })).toHaveCount(0);
  await expect(readIdentity.getByRole("button", { name: "Edit identity details" })).toHaveCount(0);
  expect(errors.filter(handled(400))).toEqual([]);
});

test("staff request a document, the vendor sends it, staff ask for a correction, the vendor resends and staff accept", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "MANAGER");
  const vendor = await addVendorWithLogin(page, "Documents");
  const sheet = await openVendorSheet(page, vendor.name);
  const requests = sheet.getByRole("region", { name: "Document requests" });
  await expect(requests.getByText("No documents requested yet.")).toBeVisible();

  // Staff ask for the PAN card with a message.
  await requests.getByRole("button", { name: "Request a document" }).click();
  const ask = page.getByRole("dialog", { name: "Request a document" });
  await ask.getByLabel("Message to the vendor").fill("Both sides of the card please");
  await ask.getByRole("button", { name: "Request document" }).click();
  await expect(page.getByText("Document requested.")).toBeVisible();
  const staffItem = requests.getByRole("listitem").filter({ hasText: "PAN card" }).first();
  await expect(staffItem).toContainText("Requested");
  await expect(staffItem).toContainText("No file sent yet.");

  // The vendor sees the request and the message, a wrong file type is refused before sending, and a PDF goes.
  const { context, page: portal } = await vendorPage(browser, vendor);
  const card = portal.locator('[data-slot="card"]').filter({ hasText: "Documents we asked for" });
  const item = card.getByRole("listitem").filter({ hasText: "PAN card" }).first();
  await expect(item).toContainText("Requested");
  await expect(item).toContainText("First Attempt: Document requested");
  await expect(item).toContainText("Both sides of the card please");
  await item.getByLabel("Send the file").setInputFiles({ name: "deepa-pan.docx", mimeType: "application/msword", buffer: Buffer.from("Deepa") });
  await expect(item.getByText("The document must be a PDF, JPG or PNG file.")).toBeVisible();
  await expect(item.getByRole("button", { name: "Send file" })).toBeDisabled();
  await item.getByLabel("Send the file").setInputFiles({ name: "deepa-pan.pdf", mimeType: "application/pdf", buffer: PDF });
  await item.getByRole("button", { name: "Send file" }).click();
  await expect(portal.getByText("File sent.")).toBeVisible();
  await expect(item).toContainText("Submitted");
  await expect(item).toContainText("Version 1: deepa-pan.pdf");
  await expect(item).toContainText("You: File submitted");
  await expect(item.getByLabel("Send the file")).toHaveCount(0);

  // Staff see the file, download it, and ask for a correction; the comment is required.
  const sheet2 = await openVendorSheet(page, vendor.name);
  const requests2 = sheet2.getByRole("region", { name: "Document requests" });
  const staffItem2 = requests2.getByRole("listitem").filter({ hasText: "PAN card" }).first();
  await expect(staffItem2).toContainText("Submitted");
  const [download] = await Promise.all([page.waitForEvent("download"), staffItem2.getByRole("button", { name: "Download version 1, deepa-pan.pdf" }).click()]);
  expect(download.suggestedFilename()).toBe("deepa-pan.pdf");
  await staffItem2.getByRole("button", { name: "Ask for correction" }).click();
  const correct = page.getByRole("dialog", { name: "Ask for a correction" });
  await correct.getByRole("button", { name: "Ask for correction" }).click();
  await expect(correct.getByText("Write a comment the vendor can act on.")).toBeVisible();
  await correct.getByLabel("What to correct").fill("The back of the card is missing");
  await correct.getByRole("button", { name: "Ask for correction" }).click();
  await expect(correct).toBeHidden();
  await expect(staffItem2).toContainText("Correction needed");
  await expect(staffItem2).toContainText("The back of the card is missing");

  // The vendor reads the comment, never a staff name, and sends a corrected file: a second version.
  await portal.reload();
  await expect(item).toContainText("Correction needed");
  await expect(item).toContainText("First Attempt: Correction requested");
  await expect(item).toContainText("The back of the card is missing");
  await expect(portal.getByText("Deepa (Manager)")).toHaveCount(0);
  await item.getByLabel("Send a corrected file").setInputFiles({ name: "deepa-pan-both-sides.pdf", mimeType: "application/pdf", buffer: PDF });
  await item.getByRole("button", { name: "Send corrected file" }).click();
  await expect(portal.getByText("Corrected file sent.")).toBeVisible();
  await expect(item).toContainText("Submitted");
  await expect(item).toContainText("You: Corrected file submitted (version 2)");
  await expect(item).toContainText("Version 1: deepa-pan.pdf");
  await expect(item).toContainText("Version 2: deepa-pan-both-sides.pdf");

  // Staff accept it: the request closes on both sides and nothing more can be sent.
  await openVendorSheet(page, vendor.name);
  await expect(staffItem2).toContainText("Version 2: deepa-pan-both-sides.pdf");
  await staffItem2.getByRole("button", { name: "Accept" }).click();
  await page.getByRole("dialog", { name: "Accept this document?" }).getByRole("button", { name: "Accept document" }).click();
  await expect(staffItem2).toContainText("Accepted");
  await expect(staffItem2.getByRole("button", { name: "Accept" })).toHaveCount(0);
  await expect(staffItem2.getByRole("button", { name: "Cancel request" })).toHaveCount(0);
  await expect(requests2.getByText("Accepted: PAN card")).toBeVisible();
  await portal.reload();
  await expect(item).toContainText("Accepted. Nothing more to do.");
  await expect(item.getByLabel("Send a corrected file")).toHaveCount(0);
  await expect(item.getByLabel("Send the file")).toHaveCount(0);
  await context.close();

  // Accounts reads the request and its history but cannot ask, comment or decide.
  await signInAs(page, "ACCOUNTS");
  const readOnly = (await openVendorSheet(page, vendor.name)).getByRole("region", { name: "Document requests" });
  await expect(readOnly.getByRole("listitem").filter({ hasText: "PAN card" }).first()).toContainText("Accepted");
  await expect(readOnly.getByRole("button", { name: "Request a document" })).toHaveCount(0);
  expect(errors.filter(handled(400))).toEqual([]);
});

test("a file a vendor sends shows a files-waiting badge in the list, and the filter keeps that vendor until staff accept it", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  const sender = await addVendorWithLogin(page, `Files ${tag} sender`);
  const quiet = await addVendor(page, `Files ${tag} quiet`);
  const request = await page.request.post(`${API_URL}/vendors/${sender.id}/document-requests`, { data: { kind: "BANK_PROOF" }, headers: WRITE_HEADERS });
  expect(request.ok(), "request a document").toBe(true);
  const { id: requestId } = (await request.json()) as { id: string };

  // Nothing is waiting yet: no badge on either row.
  await page.goto(`/vendors?q=${encodeURIComponent(`Files ${tag}`)}`);
  const senderRow = page.getByRole("row").filter({ hasText: sender.name });
  const quietRow = page.getByRole("row").filter({ hasText: quiet.name });
  await expect(senderRow).toHaveCount(1);
  await expect(quietRow).toHaveCount(1);
  await expect(senderRow.getByText("file waiting")).toHaveCount(0);

  // The vendor sends the file through the portal.
  const { context, page: portal } = await vendorPage(browser, sender);
  const item = portal.getByRole("listitem").filter({ hasText: "Bank proof" }).first();
  await item.getByLabel("Send the file").setInputFiles({ name: "deepa-cheque.pdf", mimeType: "application/pdf", buffer: PDF });
  await item.getByRole("button", { name: "Send file" }).click();
  await expect(portal.getByText("File sent.")).toBeVisible();
  await context.close();

  // The Manager sees the badge on that vendor only, and the filter keeps that vendor and drops the other.
  await page.reload();
  await expect(senderRow.getByText("1 file waiting")).toBeVisible();
  await expect(quietRow.getByText("file waiting")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Filter by document review" }).click();
  await page.getByRole("option", { name: "Files waiting for review" }).click();
  await expect(page).toHaveURL(/[?&]filesWaiting=true/);
  await expect(senderRow).toHaveCount(1);
  await expect(quietRow).toHaveCount(0);

  // Once staff accept the file nothing waits: the badge goes and the filter finds no one.
  const accepted = await page.request.post(`${API_URL}/vendors/${sender.id}/document-requests/${requestId}/accept`, { data: {}, headers: WRITE_HEADERS });
  expect(accepted.ok(), "accept the document").toBe(true);
  await page.reload();
  await expect(page.getByRole("row").filter({ hasText: sender.name })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Filter by document review" }).click();
  await page.getByRole("option", { name: "All documents" }).click();
  await expect(page).not.toHaveURL(/filesWaiting/);
  await expect(senderRow).toHaveCount(1);
  await expect(senderRow.getByText("file waiting")).toHaveCount(0);
  expect(errors.filter(handled(400))).toEqual([]);
});
