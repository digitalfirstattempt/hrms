import { expect, test } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs, userFor } from "./users";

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

  // A bad phone passes the step check; Enter acts as Next; the API refuses it at the end and the wizard goes back to step 1.
  await sheet.getByLabel("Agency name").fill(`Deepa Staffing ${Date.now().toString(36)}`);
  await sheet.getByRole("textbox", { name: "City" }).fill("Pune");
  await sheet.getByLabel("Contact person").fill("Deepa");
  await sheet.getByLabel("Phone").fill("12345");
  await sheet.getByLabel("Phone").press("Enter");
  await expect(sheet.getByText("Step 2 of 4")).toBeVisible();
  await sheet.getByRole("button", { name: "Back" }).click();
  await expect(sheet.getByRole("textbox", { name: "City" })).toHaveValue("Pune");
  await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await sheet.getByRole("button", { name: "Add vendor" }).click();
  await expect(sheet.getByText("Step 1 of 4")).toBeVisible();
  await expect(sheet.getByText("Enter a 10-digit mobile number, with or without +91.")).toBeVisible();
  await expect(sheet.getByLabel("Phone")).toBeFocused();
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
  // Nothing supplied yet: four counts of 0, no success rate and no time to submit.
  await expect(row.getByRole("cell", { name: "0", exact: true })).toHaveCount(4);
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
  await page.getByRole("button", { name: /^Draft \d+$/ }).click();
  await expect(page).toHaveURL(/state=DRAFT/);
  const draftRow = page.getByRole("row").filter({ hasText: draftName });
  await expect(draftRow).toHaveCount(1);
  await expect(draftRow).toContainText("Not a vendor yet");
  expect(errors).toEqual([]);

  await signInAs(page, "TL");
  await page.goto("/vendors/onboarding");
  await expect(page.getByText("No access")).toBeVisible();
});
