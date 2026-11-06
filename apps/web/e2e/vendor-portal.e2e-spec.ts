import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

const PASSWORD = "vendor-e2e-password";
const PDF = Buffer.from("%PDF-1.7\nDeepa resume\n%%EOF\n");

type Vendor = { id: string; name: string; email: string };

/** A valid Indian mobile number that no other run uses. */
function randomPhone() {
  return `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;
}

/** A Manager (signed in on `page`) adds a vendor and gives it a portal login, as staff do in the vendors page. */
async function createVendorWithLogin(page: Page, label: string, sourcing: object = {}): Promise<Vendor> {
  const tag = randomUUID().slice(0, 8);
  const name = `Deepa Staffing ${label} ${tag}`;
  const email = `deepa.vendor.${tag}@agency.test`;
  const created = await page.request.post(`${API_URL}/vendors`, {
    data: { name, city: "Pune", contactName: "Deepa", contactPhone: randomPhone(), ...sourcing },
    headers: WRITE_HEADERS,
  });
  expect(created.ok(), "add vendor").toBe(true);
  const { id } = (await created.json()) as { id: string };
  const login = await page.request.post(`${API_URL}/vendors/${id}/login`, { data: { email, password: PASSWORD }, headers: WRITE_HEADERS });
  expect(login.ok(), "give the vendor a login").toBe(true);
  return { id, name, email };
}

/** Signs a vendor in through the portal's own form, in a fresh browser context (no staff cookie). */
async function vendorPage(browser: Browser, vendor: Vendor) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/vendor");
  // No vendor session yet: the portal sends the visitor to its own sign-in.
  await expect(page).toHaveURL(/\/vendor\/login$/);
  await page.getByLabel("Email").fill(vendor.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/vendor$/);
  await expect(page.getByRole("heading", { name: `Welcome, ${vendor.name}` })).toBeVisible();
  return { context, page };
}

test("a vendor submits a candidate with a resume and sees only their own submissions", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const first = await createVendorWithLogin(page, "A");
  const second = await createVendorWithLogin(page, "B");

  const { context, page: vendor } = await vendorPage(browser, first);
  // The portal has its own frame: no staff sidebar, no staff links.
  await expect(vendor.locator('[data-sidebar="content"]')).toHaveCount(0);
  await expect(vendor.getByRole("link", { name: "Clients" })).toHaveCount(0);

  const name = `Deepa Candidate ${randomUUID().slice(0, 8)}`;
  const phone = randomPhone();
  const form = vendor.getByRole("form", { name: "Submit a candidate" });

  // A missing consent and resume are refused before anything is sent.
  await form.getByLabel("Full name").fill(name);
  await form.getByLabel("Mobile").fill(phone);
  await form.getByRole("button", { name: "Submit candidate" }).click();
  await expect(form.getByText("Choose the resume.")).toBeVisible();
  await expect(form.getByText("Confirm that the candidate agreed")).toBeVisible();

  await form.getByLabel("Current location").fill("Pune");
  await form.getByLabel("Experience in years").fill("2");
  await form.getByLabel("Experience in months").fill("3");
  await form.getByRole("combobox", { name: "Notice period" }).click();
  await vendor.getByRole("option", { name: "30 days" }).click();
  await form.getByLabel("Current CTC").fill("240000");
  await form.getByLabel("Resume").setInputFiles({ name: "deepa-cv.pdf", mimeType: "application/pdf", buffer: PDF });
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "Submit candidate" }).click();
  await expect(vendor.getByText(`${name} submitted.`)).toBeVisible();

  const row = vendor.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(phone);
  await expect(row).toContainText("Submitted");
  await expect(row).toContainText("deepa-cv.pdf");
  await expect(row).toContainText("2 yrs 3 mos");

  // The vendor's manager finds the candidate, sees which vendor sent them, and leaves a remark for the vendor.
  await page.goto(`/candidates?q=${encodeURIComponent(name)}`);
  const staffRow = page.getByRole("row").filter({ hasText: name });
  await expect(staffRow).toContainText(`via ${first.name}`);
  await staffRow.getByRole("button", { name }).click();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet.getByText(first.name)).toBeVisible();
  await sheet.getByRole("button", { name: "Edit" }).click();
  const editSheet = page.getByRole("dialog", { name: "Edit candidate" });
  await editSheet.getByLabel(`Remark for ${first.name}`).fill("Round 1 on Monday at 11 am");
  await editSheet.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(`${name} updated.`)).toBeVisible();
  await vendor.reload();
  await expect(vendor.getByRole("row").filter({ hasText: name })).toContainText("Round 1 on Monday at 11 am");

  // The same phone again is refused with a sentence that names no one.
  await form.getByLabel("Full name").fill("Deepa Again");
  await form.getByLabel("Mobile").fill(phone);
  await form.getByLabel("Current location").fill("Pune");
  await form.getByLabel("Experience in years").fill("1");
  await form.getByRole("combobox", { name: "Notice period" }).click();
  await vendor.getByRole("option", { name: "15 days" }).click();
  await form.getByLabel("Current CTC").fill("100000");
  await form.getByLabel("Resume").setInputFiles({ name: "again.pdf", mimeType: "application/pdf", buffer: PDF });
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "Submit candidate" }).click();
  await expect(form.getByRole("alert")).toHaveText("We already have this candidate, so it cannot be submitted again.");

  // Another vendor sees nothing of it.
  const { context: otherContext, page: other } = await vendorPage(browser, second);
  await expect(other.getByText("No submissions yet")).toBeVisible();
  await expect(other.getByText(name)).toHaveCount(0);

  // A vendor session is no staff session: the staff API refuses it and the staff app sends it to its own sign-in.
  expect((await context.request.get(`${API_URL}/candidates`)).status()).toBe(401);
  expect((await context.request.get(`${API_URL}/vendors`)).status()).toBe(401);
  await vendor.goto("/dashboard");
  await expect(vendor).toHaveURL(/\/login\?next=%2Fdashboard$/);

  await context.close();
  await otherContext.close();
});

test("a Manager shares a requirement with a vendor; the vendor sees the job and downloads the JD, never the client", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  const clientName = `Deepa Textiles ${tag}`;
  const title = `Sales executive ${tag}`;
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), path).toBe(true);
    return (await response.json()) as { id: string };
  };
  const client = await post("/clients", { name: clientName });
  await createApprovedRequirement(page, { clientId: client.id, title, openings: 2, location: "Surat", description: "Field sales of fabrics.\nTwo years of experience." });
  const first = await createVendorWithLogin(page, "R1");
  const second = await createVendorWithLogin(page, "R2");

  // Staff share the job from the vendor's sheet.
  await page.goto(`/vendors?q=${encodeURIComponent(first.name)}`);
  await page.getByRole("button", { name: first.name }).click();
  const sheet = page.getByRole("dialog", { name: first.name });
  await expect(sheet.getByText("No requirements shared yet.")).toBeVisible();
  await sheet.getByRole("button", { name: "Assign requirement" }).click();
  await sheet.getByRole("searchbox", { name: "Search open requirements" }).fill(title);
  await sheet.getByRole("button", { name: `Share ${title}` }).click();
  await expect(page.getByText(`${title} shared with ${first.name}.`)).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet.getByText(title)).toBeVisible();
  await expect(sheet.getByText(clientName)).toBeVisible();

  // The vendor sees the job, its location and text, but no client; the JD downloads as a text file.
  const { context, page: vendor } = await vendorPage(browser, first);
  const card = vendor.getByRole("article", { name: title });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Surat");
  await card.getByText("Show job description").click();
  await expect(card).toContainText("Field sales of fabrics.");
  await expect(vendor.getByText(clientName)).toHaveCount(0);
  const [download] = await Promise.all([vendor.waitForEvent("download"), card.getByRole("button", { name: `Download JD for ${title}` }).click()]);
  expect(download.suggestedFilename()).toBe(`${title}-JD.txt`);

  // Another vendor sees nothing of it.
  const { context: otherContext, page: other } = await vendorPage(browser, second);
  await expect(other.getByText("No requirements assigned yet")).toBeVisible();
  await expect(other.getByText(title)).toHaveCount(0);

  // Staff stop sharing: it leaves the vendor's list.
  await sheet.getByRole("button", { name: `Stop sharing ${title}` }).click();
  await expect(page.getByText(`${title} is no longer shared with ${first.name}.`)).toBeVisible();
  await vendor.reload();
  await expect(vendor.getByText("No requirements assigned yet")).toBeVisible();

  await context.close();
  await otherContext.close();
});

test("a vendor submits against an assigned requirement and downloads every JD as one zip (T-708)", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  const clientName = `Deepa Textiles ${tag}`;
  const titles = [`Sales executive ${tag}`, `Accounts assistant ${tag}`];
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), path).toBe(true);
    return (await response.json()) as { id: string };
  };
  const client = await post("/clients", { name: clientName });
  const jobs = [];
  for (const title of titles) jobs.push(await createApprovedRequirement(page, { clientId: client.id, title, openings: 1, location: "Surat", description: `Work for ${title}.` }));
  const vendor = await createVendorWithLogin(page, "Z1");
  for (const job of jobs) await post(`/vendors/${vendor.id}/requirements`, { requirementId: job.id });

  const { context, page: portal } = await vendorPage(browser, vendor);
  // One zip with a text file per assigned job.
  const [zip] = await Promise.all([portal.waitForEvent("download"), portal.getByRole("button", { name: "Download all JDs" }).click()]);
  expect(zip.suggestedFilename()).toBe("Assigned-JDs.zip");

  // The vendor picks one of its assigned jobs; the picker names no client.
  const name = `Deepa Candidate ${tag}`;
  const form = portal.getByRole("form", { name: "Submit a candidate" });
  await form.getByLabel("Full name").fill(name);
  await form.getByLabel("Mobile").fill(randomPhone());
  await form.getByLabel("Current location").fill("Pune");
  await form.getByLabel("Experience in years").fill("2");
  await form.getByRole("combobox", { name: "Notice period" }).click();
  await portal.getByRole("option", { name: "30 days" }).click();
  await form.getByLabel("Current CTC").fill("240000");
  await form.getByRole("combobox", { name: "Requirement" }).click();
  await expect(portal.getByRole("option", { name: "No specific requirement" })).toBeVisible();
  await expect(portal.getByRole("option", { name: new RegExp(clientName) })).toHaveCount(0);
  await portal.getByRole("option", { name: `${titles[0]} · Surat` }).click();
  await form.getByLabel("Resume").setInputFiles({ name: "deepa-cv.pdf", mimeType: "application/pdf", buffer: PDF });
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "Submit candidate" }).click();
  await expect(portal.getByText(`${name} submitted.`)).toBeVisible();
  // The vendor sees a stage, never the job or the client.
  const row = portal.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Interested");
  await expect(portal.getByText(clientName)).toHaveCount(0);

  // Staff find the candidate already in the pipeline for that requirement.
  await page.goto(`/candidates/pipeline?q=${encodeURIComponent(name)}`);
  const column = page.getByRole("region", { name: "Interested", exact: true });
  await expect(column).toContainText(name);
  await expect(column).toContainText(titles[0]);
  await expect(column).toContainText(clientName);

  await context.close();
});

test("a vendor with no assigned requirement gets no zip button and no picker; a search with no match keeps the button (T-708)", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  const empty = await createVendorWithLogin(page, "E1");
  const some = await createVendorWithLogin(page, "E2");
  const client = (await (await page.request.post(`${API_URL}/clients`, { data: { name: `Deepa Textiles ${tag}` }, headers: WRITE_HEADERS })).json()) as { id: string };
  const title = `Sales executive ${tag}`;
  const job = await createApprovedRequirement(page, { clientId: client.id, title, openings: 1, location: "Surat" });
  expect((await page.request.post(`${API_URL}/vendors/${some.id}/requirements`, { data: { requirementId: job.id }, headers: WRITE_HEADERS })).ok()).toBe(true);

  const { context: emptyContext, page: nothing } = await vendorPage(browser, empty);
  await expect(nothing.getByText("No requirements assigned yet")).toBeVisible();
  await expect(nothing.getByRole("button", { name: "Download all JDs" })).toHaveCount(0);
  await expect(nothing.getByRole("combobox", { name: "Requirement" })).toHaveCount(0);
  // Typing a search does not make a zip of nothing appear (it would be a 404).
  await nothing.goto("/vendor?rq=sales");
  await expect(nothing.getByText("No requirements match this search")).toBeVisible();
  await expect(nothing.getByRole("button", { name: "Download all JDs" })).toHaveCount(0);

  const { context, page: portal } = await vendorPage(browser, some);
  await expect(portal.getByRole("button", { name: "Download all JDs" })).toBeVisible();
  await portal.goto("/vendor?rq=zzz-no-match");
  await expect(portal.getByText("No requirements match this search")).toBeVisible();
  // The zip holds every assigned job, not the searched page, so the button stays.
  await expect(portal.getByRole("button", { name: "Download all JDs" })).toBeVisible();
  const [zip] = await Promise.all([portal.waitForEvent("download"), portal.getByRole("button", { name: "Download all JDs" }).click()]);
  expect(zip.suggestedFilename()).toBe("Assigned-JDs.zip");

  await emptyContext.close();
  await context.close();
});

test("with more than a page of assigned requirements the picker gets a search, and a job beyond the first page can be chosen (T-708)", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signInAs(page, "MANAGER");
  const tag = randomUUID().slice(0, 8);
  const client = (await (await page.request.post(`${API_URL}/clients`, { data: { name: `Deepa Textiles ${tag}` }, headers: WRITE_HEADERS })).json()) as { id: string };
  const vendor = await createVendorWithLogin(page, "P1");
  const titles = Array.from({ length: 101 }, (_, i) => `Picker ${tag} ${String(i + 1).padStart(3, "0")}`);
  // Oldest first, so the first title is the 101st newest: past the picker's page of 100.
  for (let at = 0; at < titles.length; at += 1) {
    const { id } = await createApprovedRequirement(page, { clientId: client.id, title: titles[at], openings: 1, location: "Surat" });
    const shared = await page.request.post(`${API_URL}/vendors/${vendor.id}/requirements`, { data: { requirementId: id }, headers: WRITE_HEADERS });
    expect(shared.ok(), titles[at]).toBe(true);
  }

  const { context, page: portal } = await vendorPage(browser, vendor);
  const form = portal.getByRole("form", { name: "Submit a candidate" });
  await form.getByRole("combobox", { name: "Requirement" }).click();
  await expect(portal.getByRole("option", { name: new RegExp(titles[0]) })).toHaveCount(0);
  await portal.keyboard.press("Escape");
  // A search box now sits above the picker; searching reaches the job that was not in the first page.
  await form.getByRole("searchbox", { name: "Search your requirements" }).fill(titles[0]);
  await form.getByRole("combobox", { name: "Requirement" }).click();
  await portal.getByRole("option", { name: `${titles[0]} · Surat` }).click();
  await expect(form.getByRole("combobox", { name: "Requirement" })).toContainText(titles[0]);
  // The choice survives a search that no longer lists it.
  await form.getByRole("searchbox", { name: "Search your requirements" }).fill(titles[1]);
  await expect(form.getByRole("combobox", { name: "Requirement" })).toContainText(titles[0]);

  const name = `Deepa Candidate ${tag}`;
  await form.getByLabel("Full name").fill(name);
  await form.getByLabel("Mobile").fill(randomPhone());
  await form.getByLabel("Current location").fill("Pune");
  await form.getByLabel("Experience in years").fill("2");
  await form.getByRole("combobox", { name: "Notice period" }).click();
  await portal.getByRole("option", { name: "30 days" }).click();
  await form.getByLabel("Current CTC").fill("240000");
  await form.getByLabel("Resume").setInputFiles({ name: "deepa-cv.pdf", mimeType: "application/pdf", buffer: PDF });
  await form.getByRole("checkbox").check();
  await form.getByRole("button", { name: "Submit candidate" }).click();
  await expect(portal.getByText(`${name} submitted.`)).toBeVisible();

  await page.goto(`/candidates/pipeline?q=${encodeURIComponent(name)}`);
  await expect(page.getByRole("region", { name: "Interested", exact: true })).toContainText(titles[0]);
  await context.close();
});

test("a signed-in staff member is sent to the vendor sign-in, and the vendor sign-in says what is wrong", async ({ page }) => {
  await signInAs(page, "BOSS");
  await page.goto("/vendor");
  await expect(page).toHaveURL(/\/vendor\/login$/);
  await page.getByLabel("Email").fill("nobody@agency.test");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("#login-error")).toHaveText("Email or password is incorrect.");
});

test("a vendor sees its own specialties, cities and capacity read only, and not another vendor's (T-960)", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const mine = await createVendorWithLogin(page, "P1", { specialties: ["BFSI", "SALES"], preferredCities: ["Pune", "Surat"], sourcingCapacity: 40 });
  const other = await createVendorWithLogin(page, "P2", { specialties: ["BPO"], preferredCities: ["Chennai"], sourcingCapacity: 15 });

  const { context, page: portal } = await vendorPage(browser, mine);
  const card = portal.locator('[data-slot="card"]', { has: portal.getByText("Your sourcing profile", { exact: true }) });
  await expect(card.getByText("BFSI", { exact: true })).toBeVisible();
  await expect(card.getByText("Sales", { exact: true })).toBeVisible();
  await expect(card.getByText("Pune", { exact: true })).toBeVisible();
  await expect(card.getByText("Surat", { exact: true })).toBeVisible();
  await expect(card.getByText("40 candidates a month")).toBeVisible();
  // Another vendor's values and any control to change them are absent.
  await expect(card.getByText("Chennai")).toHaveCount(0);
  await expect(card.getByText("15 candidates a month")).toHaveCount(0);
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(card.getByRole("textbox")).toHaveCount(0);
  await context.close();
  expect(other.id).not.toBe(mine.id);
});

test("a recruiter seat does not see the sourcing profile card; a vendor with nothing stated sees Not stated (T-960)", async ({ page, browser }) => {
  await signInAs(page, "MANAGER");
  const vendor = await createVendorWithLogin(page, "P3");

  const { context, page: main } = await vendorPage(browser, vendor);
  const card = main.locator('[data-slot="card"]', { has: main.getByText("Your sourcing profile", { exact: true }) });
  await expect(card.getByText("Not stated")).toHaveCount(3);

  const seatEmail = `deepa.seat.${randomUUID().slice(0, 8)}@agency.test`;
  const made = await main.request.post(`${API_URL}/vendor-portal/seats`, { data: { name: "Deepa Seat", email: seatEmail, password: PASSWORD }, headers: WRITE_HEADERS });
  expect(made.ok(), "add recruiter seat").toBe(true);

  const { context: seatContext, page: seat } = await vendorPage(browser, { ...vendor, email: seatEmail });
  await expect(seat.getByText("Your verification", { exact: true })).toHaveCount(0);
  await expect(seat.getByText("Your sourcing profile", { exact: true })).toHaveCount(0);
  await seatContext.close();
  await context.close();
});
