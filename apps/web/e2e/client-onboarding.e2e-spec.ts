import { CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL, CLIENT_ONBOARDING_STATUS_LABEL } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL } from "./env";
import { signInAs } from "./users";

// Client self-onboarding (T-830, F-097, D-324): staff issue a link, the client opens it signed out, sends company details and a document,
// and staff approve the submission into a client in Clients > Onboarding. The client sees nothing else of the app.
//
// The public intake counts per client IP in the API's memory: 5 submissions an hour (INTAKE_SUBMITS_PER_IP, D-324). A run sends one, so
// the sixth run within an hour is answered "Too many requests. Try again in N minutes." and fails at "Send details"; set a higher INTAKE_SUBMITS_PER_IP
// in the lane's own .env (T-1475, D-864), restart the API (the counters are in memory) or wait. Production keeps 5.

/** A small PDF: the API checks the `%PDF` signature, not the rest. */
const pdf = (text: string) => Buffer.from(`%PDF-1.7\n${text}\n%%EOF\n`);

test("the Owner issues a link, a signed-out client sends details and a document, and the Owner approves it into a client", async ({ page, browser }) => {
  const staffErrors = consoleErrors(page);
  const run = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  const company = `Deepa Textiles ${run}`;
  const contact = `Deepa Contact ${run}`;
  const fileName = `gst-certificate-${run}.pdf`;

  // Staff: New link names who it is for, then shows the link once.
  await signInAs(page, "BOSS");
  await page.goto("/clients/onboarding");
  await page.getByRole("button", { name: "New link" }).click();
  const create = page.getByRole("dialog", { name: "New onboarding link" });
  await create.getByLabel("Who is it for").fill(company);
  await create.getByRole("button", { name: "Create link" }).click();
  const ready = page.getByRole("dialog", { name: "Link ready" });
  const link = await ready.getByLabel("Onboarding link").inputValue();
  expect(link).toMatch(/\/onboard\/[\w-]{20,}$/);
  await ready.getByRole("button", { name: "Done" }).click();

  // The link is listed as open, under the name it was made for.
  await page.getByRole("tab", { name: "Links" }).click();
  await expect(page.getByRole("row").filter({ hasText: company })).toContainText("Open");

  // The client: a fresh browser with no session opens the link. It greets them by the name staff gave and shows no part of the app.
  const client = await (await browser.newContext()).newPage();
  const clientErrors = consoleErrors(client);
  await client.goto(link);
  await expect(client.getByText(`Welcome, ${company}`)).toBeVisible();
  await expect(client.getByRole("navigation")).toHaveCount(0);

  // An empty form is held back by the browser; the company name and the main contact are what it needs.
  const form = client.getByRole("form", { name: "Company details" });
  await form.getByLabel(/^Company name/).fill(company);
  await form.getByLabel("Industry", { exact: true }).fill("Textiles");
  await form.getByLabel("Address").fill("12 Test Road, Pune");
  await form.getByLabel("City").fill("Pune");
  await form.getByLabel("State").fill("Maharashtra");
  await form.getByLabel(/^Name/).fill(contact);
  await form.getByLabel(/^Role/).fill("Director");
  await form.getByLabel(/^Email/).fill(`deepa.${run}@firstattempt.test`);
  await form.getByRole("button", { name: "Send details" }).click();
  await expect(client.getByText("Details received")).toBeVisible();
  await expect(client.getByText(/ONB-\d{4,}/)).toBeVisible();

  // A file the API cannot take is refused with a sentence before anything is sent; a PDF goes up and is listed.
  const upload = client.getByRole("form", { name: "Upload a document" });
  await upload.locator("input[type=file]").setInputFiles({ name: "notes.docx", mimeType: "application/msword", buffer: Buffer.from("Deepa") });
  await upload.getByRole("button", { name: "Upload document" }).click();
  await expect(upload.getByText("The document must be a PDF, JPG or PNG file.")).toBeVisible();
  await upload.locator("input[type=file]").setInputFiles({ name: fileName, mimeType: "application/pdf", buffer: pdf(`Deepa GST ${run}`) });
  await upload.getByRole("button", { name: "Upload document" }).click();
  const sent = client.getByRole("list", { name: "Documents sent" });
  await expect(sent).toContainText(fileName);
  await expect(sent).toContainText(CLIENT_ONBOARDING_DOCUMENT_KIND_LABEL.GST_CERTIFICATE);
  await client.getByRole("button", { name: "I am done" }).click();
  await expect(client.getByText("Thank you")).toBeVisible();
  expect(clientErrors).toEqual([]);

  // Staff: the submission waits as Pending with its document.
  await page.goto("/clients/onboarding");
  await page.getByRole("textbox", { name: "Search submissions" }).fill(company);
  await page.getByRole("textbox", { name: "Search submissions" }).press("Enter");
  const row = page.getByRole("row").filter({ hasText: company });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(CLIENT_ONBOARDING_STATUS_LABEL.PENDING);
  await expect(row).toContainText(contact);
  await row.getByRole("button", { name: `Open ${company}` }).click();
  const sheet = page.getByRole("dialog", { name: company });
  await expect(sheet).toContainText("Textiles");
  await expect(sheet).toContainText("Maharashtra");
  await expect(sheet).toContainText(contact);
  await expect(sheet).toContainText(fileName);

  // Approve it: the Owner keeps the new client, and the sheet links to it.
  await sheet.getByRole("button", { name: "Approve and add client" }).click();
  await expect(page.getByText("Approved. The client was added.")).toBeVisible();
  await expect(sheet).toContainText(CLIENT_ONBOARDING_STATUS_LABEL.APPROVED);
  await expect(sheet.getByRole("button", { name: "Approve and add client" })).toHaveCount(0);
  const open = sheet.getByRole("link", { name: "Open the client" });
  await expect(open).toBeVisible();

  // The client exists with the company's details and its main contact.
  const found = await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(company)}`);
  const clients = ((await found.json()) as { items: { id: string; name: string; city: string | null }[] }).items;
  expect(clients).toHaveLength(1);
  expect(clients[0].city).toBe("Pune");
  await expect(open).toHaveAttribute("href", `/clients?open=${clients[0].id}`);

  // The link the client used now reads Used.
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.getByRole("tab", { name: "Links" }).click();
  await expect(page.getByRole("row").filter({ hasText: company })).toContainText("Used");
  expect(staffErrors).toEqual([]);
});
