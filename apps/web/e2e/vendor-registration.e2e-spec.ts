import { randomUUID } from "node:crypto";
import { SLA_CLOCKS, SLA_CLOCK_LABEL, VENDOR_REGISTRATION_SOURCE_LABEL, registrationDocumentsFor } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";
import { approveVendor, giveVendorLoginAndAccept, vendorPage } from "./vendor-fixture";

/** A valid Indian mobile number that no other run uses. */
function randomPhone() {
  return `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;
}

// T-1919 (T-1905, T-1906, D-1930, D-1931): a Manager issues a registration link, a vendor registers through it with no session,
// staff see the vendor with its source, and the portal's Turnaround card is read only and shows nothing of staff.
test("a Manager issues a registration link, a vendor registers through it and staff see its source", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  const label = `Deepa drive ${tag}`;

  await page.goto("/vendors/registration-links");
  await page.getByRole("button", { name: "New link" }).click();
  const dialog = page.getByRole("dialog", { name: "New registration link" });
  await dialog.getByLabel("Who is it for").fill(label);
  await dialog.getByRole("button", { name: "Create link" }).click();
  const ready = page.getByRole("dialog", { name: "Link ready" });
  const link = await ready.getByLabel("Registration link").inputValue();
  expect(link).toMatch(/\/vendor-register\/[^/]+$/);
  await ready.getByRole("button", { name: "Done" }).click();
  const linkRow = page.getByRole("row").filter({ hasText: label });
  await expect(linkRow).toContainText("Open");

  // The vendor opens it with no session and registers.
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto(new URL(link).pathname);
  const form = visitor.getByRole("form", { name: "Vendor registration" });
  const name = `Deepa Staffing ${tag}`;
  await form.getByLabel(/^Company name/).fill(name);
  await form.getByLabel(/^Contact person/).fill("Deepa");
  await form.getByLabel(/^Email/).fill(`deepa.${tag}@agency.test`);
  await form.getByLabel(/^Mobile/).fill(randomPhone());
  await form.getByLabel(/^Registered address/).fill("12 Station Road, Pune");
  await form.getByLabel(/^Base city/).fill("Pune");
  await form.getByRole("combobox", { name: /^Base state/ }).click();
  await visitor.getByRole("option", { name: "Maharashtra" }).click();
  await form.getByLabel(/^PIN code/).fill("411001");
  // T-2065 (D-2142): a staffing company's KYC files.
  for (const doc of registrationDocumentsFor("AGENCY")) {
    await form.locator(`#doc-${doc.field}`).setInputFiles({ name: `${doc.field}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Deepa\n") });
  }
  await form.getByLabel("City", { exact: true }).fill("Pune");
  await form.getByRole("combobox", { name: "State", exact: true }).click();
  await visitor.getByRole("option", { name: "Maharashtra" }).click();
  // T-1702 (D-2201): the agreement in force is on the form and must be ticked before anything is sent.
  await expect(form.getByRole("region", { name: "Vendor agreement text" })).not.toBeEmpty();
  await form.getByRole("button", { name: "Register" }).click();
  await expect(form.getByText("Read the vendor agreement and tick that you agree.")).toBeVisible();
  await form.getByRole("checkbox", { name: "I have read and agree to the Vendor Agreement and Terms & Conditions." }).check();
  await form.getByRole("button", { name: "Register" }).click();
  await expect(visitor.getByText("Thank you")).toBeVisible();
  await expect(visitor.getByText(/Your reference is/)).toBeVisible();
  // The vendor sees nothing of the staff app.
  expect((await context.request.get(`${API_URL}/vendors`)).status()).toBe(401);
  await context.close();

  // Staff: the vendor is in the onboarding review with source Shared registration link.
  const found = await page.request.get(`${API_URL}/vendors?q=${encodeURIComponent(name)}&pageSize=5`);
  expect(found.ok(), "find the vendor").toBe(true);
  const items = ((await found.json()) as { items: { id: string; name: string }[] }).items;
  const vendor = items.find((v) => v.name === name);
  expect(vendor, "the registered vendor is listed").toBeTruthy();
  await page.goto(`/vendors?q=${encodeURIComponent(name)}`);
  await page.getByRole("button", { name }).click();
  await expect(page.getByRole("dialog", { name })).toContainText(VENDOR_REGISTRATION_SOURCE_LABEL.SHARED_LINK);
  await page.keyboard.press("Escape");

  // The link counts the vendor; revoking it makes the link invalid.
  await page.goto("/vendors/registration-links");
  await expect(page.getByRole("row").filter({ hasText: label })).toContainText("1");
  await page.getByRole("button", { name: `Revoke the link for ${label}` }).click();
  await page.getByRole("button", { name: "Revoke link" }).click();
  await expect(page.getByRole("row").filter({ hasText: label })).toContainText("Revoked");
  const closed = await browser.newContext();
  const late = await closed.newPage();
  await late.goto(new URL(link).pathname);
  await expect(late.getByText("This link is not valid")).toBeVisible();
  await closed.close();

  expect(errors.filter(handled(404))).toEqual([]);
});

// T-2150 (D-2430): a page that keeps a saved form whose draft is no longer open (here: sent from another tab) makes a new
// draft and link on "Save again" instead of failing with the bad-link message.
test("saving again after the saved form is no longer open makes a new link", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  await page.goto("/vendors/registration-links");
  await page.getByRole("button", { name: "New link" }).click();
  const dialog = page.getByRole("dialog", { name: "New registration link" });
  await dialog.getByLabel("Who is it for").fill(`Deepa resume ${tag}`);
  await dialog.getByRole("button", { name: "Create link" }).click();
  const link = await page.getByRole("dialog", { name: "Link ready" }).getByLabel("Registration link").inputValue();

  const context = await browser.newContext();
  const first = await context.newPage();
  const errors = consoleErrors(first);
  await first.goto(new URL(link).pathname);
  const form = first.getByRole("form", { name: "Vendor registration" });
  const name = `Deepa Resume ${tag}`;
  await form.getByLabel(/^Company name/).fill(name);
  await form.getByRole("button", { name: "Save and finish later" }).click();
  const box = form.getByLabel("Link to finish your registration");
  const oldLink = await box.inputValue();
  expect(oldLink).toContain("#resume=");

  // A second tab opens the saved form and registers, which ends the draft.
  const second = await context.newPage();
  await second.goto(oldLink);
  const resumed = second.getByRole("form", { name: "Vendor registration" });
  await expect(resumed.getByLabel(/^Company name/)).toHaveValue(name);
  await resumed.getByLabel(/^Contact person/).fill("Deepa");
  await resumed.getByLabel(/^Email/).fill(`deepa.${tag}@agency.test`);
  await resumed.getByLabel(/^Mobile/).fill(randomPhone());
  await resumed.getByLabel(/^Registered address/).fill("12 Station Road, Pune");
  await resumed.getByLabel(/^Base city/).fill("Pune");
  await resumed.getByRole("combobox", { name: /^Base state/ }).click();
  await second.getByRole("option", { name: "Maharashtra" }).click();
  await resumed.getByLabel(/^PIN code/).fill("411001");
  for (const doc of registrationDocumentsFor("AGENCY")) {
    await resumed.locator(`#doc-${doc.field}`).setInputFiles({ name: `${doc.field}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% Deepa\n") });
  }
  await resumed.getByRole("checkbox", { name: "I have read and agree to the Vendor Agreement and Terms & Conditions." }).check();
  await resumed.getByRole("button", { name: "Register" }).click();
  await expect(second.getByText("Thank you")).toBeVisible();

  // The first tab saves again: a new draft and a new link, not "This link is not valid".
  await form.getByRole("button", { name: "Save again" }).click();
  await expect(first.getByText(/Your earlier saved form had expired/)).toBeVisible();
  await expect(box).not.toHaveValue(oldLink);
  expect(await box.inputValue()).toContain("#resume=");
  await expect(form.getByText("This link is not valid")).toHaveCount(0);
  await context.close();
  // The refused update logs one handled 404.
  expect(errors.filter(handled(404))).toEqual([]);
});

test("the vendor portal shows a read-only Turnaround card with the three clocks", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  const name = `Deepa Staffing TAT ${tag}`;
  const email = `deepa.tat.${tag}@agency.test`;
  const created = await page.request.post(`${API_URL}/vendors`, {
    data: { name, city: "Pune", contactName: "Deepa", contactPhone: randomPhone() },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add vendor").toBe(true);
  const { id } = (await created.json()) as { id: string };
  await giveVendorLoginAndAccept(page, id, email);
  await approveVendor(page, id);

  const { context, page: portal } = await vendorPage(browser, { id, name, email });
  const errors = consoleErrors(portal);
  await expect(portal.getByText("Turnaround", { exact: true })).toBeVisible();
  const group = portal.getByRole("group", { name: "Choose a turnaround clock" });
  for (const clock of SLA_CLOCKS) {
    const button = group.getByRole("button", { name: new RegExp(SLA_CLOCK_LABEL[clock]) });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(portal.getByText("Nothing is waiting")).toBeVisible();
  }
  // A vendor session opens no staff SLA route.
  expect((await context.request.get(`${API_URL}/sla?clock=SHORTLIST`)).status()).toBe(401);
  expect(errors.filter(handled(401))).toEqual([]);
  await context.close();
});
