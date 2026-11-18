import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { gstinCheckChar, PLATFORM_AGENCY_ID } from "@fa/shared";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { login, signInAs } from "./users";

// Platform billing (T-1584, F-092, D-740, D-816): the platform operator sets the seller profile, issues an agency's invoice,
// records its payment and downloads the PDF; the agency's Owner reads the same invoice. The seller GSTIN is its own row,
// apart from the client-billing company settings. The seeded Owner is the platform operator.

// No agency API creates a customer agency without an emailed link, so the spec adds the agency, its Owner and an active
// subscription straight to the database the API uses (through the API package's own `pg` and `argon2`), and removes them after.
type PgClient = { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> };
async function withDb(run: (db: PgClient) => Promise<void>) {
  const apiRequire = createRequire(resolve(__dirname, "../../api/package.json"));
  const adapterRequire = createRequire(apiRequire.resolve("@prisma/adapter-pg"));
  const { Client } = adapterRequire("pg") as { Client: new (config: { connectionString: string }) => PgClient };
  const db = new Client({ connectionString: process.env.DATABASE_URL ?? "" });
  await db.connect();
  try {
    await run(db);
  } finally {
    await db.end();
  }
}

const runId = randomBytes(3).toString("hex");
const agencyId = randomUUID();
const agencyName = `Deepa Billing Agency ${runId}`;
const owner = { id: randomUUID(), name: "Deepa Agency Owner", email: `deepa.billing.${runId}@agency.test`, password: randomBytes(12).toString("base64url") };

// The same fixed seller every run, so parallel specs and runs never change what another reads. Its GSTIN is not the
// company-settings one the API specs use (27AAPFU0939F1ZV).
const SELLER_FIRST14 = "27AABCD1234E1Z";
const SELLER = {
  legalName: "Deepa Platform Private Limited",
  gstin: `${SELLER_FIRST14}${gstinCheckChar(SELLER_FIRST14)}`,
  address: "7 Platform Lane, Mumbai, Maharashtra 400001",
};

let invoiceNumber = "";

test.beforeAll(async () => {
  const argon2 = createRequire(resolve(__dirname, "../../api/package.json"))("argon2") as { hash(text: string): Promise<string> };
  const passwordHash = await argon2.hash(owner.password);
  await withDb(async (db) => {
    await db.query(`insert into agencies (id, name, "updatedAt") values ($1, $2, now())`, [agencyId, agencyName]);
    await db.query(`insert into users (id, name, email, role, "passwordHash", "agencyId", "updatedAt") values ($1, $2, $3, 'BOSS', $4, $5, now())`, [
      owner.id,
      owner.name,
      owner.email,
      passwordHash,
      agencyId,
    ]);
    // The seller profile is a precondition of issuing, so it is set here, not by the form test above it.
    await db.query(
      `insert into platform_seller_profiles (id, "agencyId", gstin, "legalName", address, "updatedAt")
       values ($1, $2, $3, $4, $5, now())
       on conflict ("agencyId") do update set gstin = excluded.gstin, "legalName" = excluded."legalName", address = excluded.address, "updatedAt" = now()`,
      [randomUUID(), PLATFORM_AGENCY_ID, SELLER.gstin, SELLER.legalName, SELLER.address],
    );
    const plan = await db.query(`select id, "monthlyPaise" from subscription_plans where code = 'STARTER'`);
    await db.query(
      `insert into agency_subscriptions (id, "agencyId", "planId", interval, status, "pricePaise", "currentPeriodStart", "currentPeriodEnd", "updatedAt")
       values ($1, $2, $3, 'MONTHLY', 'ACTIVE', $4, now() - interval '1 day', now() + interval '29 days', now())`,
      [randomUUID(), agencyId, plan.rows[0].id, plan.rows[0].monthlyPaise],
    );
  });
});

test.afterAll(async () => {
  await withDb(async (db) => {
    const byAgency = [agencyId];
    await db.query(`delete from platform_transactions where "agencyId" = $1`, byAgency);
    await db.query(`delete from platform_payments where "agencyId" = $1`, byAgency);
    await db.query(`delete from platform_invoices where "agencyId" = $1`, byAgency);
    await db.query(`delete from subscription_notices where "subscriptionId" in (select id from agency_subscriptions where "agencyId" = $1)`, byAgency);
    await db.query(`delete from subscription_changes where "subscriptionId" in (select id from agency_subscriptions where "agencyId" = $1)`, byAgency);
    await db.query(`delete from agency_subscriptions where "agencyId" = $1`, byAgency);
    await db.query(`delete from user_sessions where "userId" = $1`, [owner.id]);
    await db.query(`delete from users where id = $1`, [owner.id]);
    await db.query(`delete from agencies where id = $1`, byAgency);
  });
});

async function useTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => window.localStorage.setItem("theme", value), theme);
}

/** The page must not scroll sideways: a wide table or card that overflows at 375px is a layout bug. */
async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}

test.describe.configure({ mode: "serial" });

test("operator sets the seller profile, with its own GSTIN and a refused bad one", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  await page.goto("/platform-billing?tab=seller");
  await expect(page.getByRole("heading", { name: "Seller details", level: 3 }).or(page.getByText("Seller details").first())).toBeVisible();
  // The seller card comes first on the tab; the lapse periods card below it has its own Edit.
  await page.getByRole("button", { name: /^(Edit|Add seller details)$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Legal name/).fill(SELLER.legalName);
  await dialog.getByLabel(/^GSTIN/).fill("27AABCD1234E1Z1");
  await dialog.getByLabel(/^Address/).fill(SELLER.address);
  await dialog.getByRole("button", { name: "Save" }).click();
  // A wrong check character is the API's sentence, by the field; the dialog stays open.
  await expect(dialog.getByText(/does not pass the check/)).toBeVisible();
  await dialog.getByLabel(/^GSTIN/).fill(SELLER.gstin);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Seller details saved.")).toBeVisible();
  await expect(page.getByText(SELLER.gstin)).toBeVisible();
  await expect(page.getByText(SELLER.legalName)).toBeVisible();
  // A reload reads it back from the API.
  await page.reload();
  await expect(page.getByText(SELLER.gstin)).toBeVisible();
  expect(errors.filter(handled(400))).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`seller tab renders cleanly, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      await signInAs(page, "BOSS");
      await page.goto("/platform-billing?tab=seller");
      await expect(page.getByText(SELLER.gstin)).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });
  }
}

test("operator issues the invoice, records the payment and downloads a PDF that names the platform seller", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  await page.goto("/platform-billing");
  await page.getByLabel("Search agencies").fill(agencyName);
  await page.getByLabel("Search agencies").press("Enter");
  const row = page.getByRole("row", { name: new RegExp(agencyName) });
  await expect(row.getByText("Not invoiced")).toBeVisible();
  await row.getByRole("button", { name: "Issue invoice" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Issue invoice" }).click();
  const issued = page.getByText(/^SUB\/\d\d-\d\d\/\d+ issued\.$/);
  await expect(issued).toBeVisible();
  invoiceNumber = ((await issued.textContent()) ?? "").replace(" issued.", "");
  await expect(row.getByText("Invoiced")).toBeVisible();

  // Issuing twice is the same invoice: the Issue button is gone for the period.
  await expect(row.getByRole("button", { name: "Issue invoice" })).toHaveCount(0);

  await row.getByRole("button", { name: "Invoices" }).click();
  const invoiceRow = page.getByRole("row", { name: new RegExp(invoiceNumber.replaceAll("/", "\\/")) });
  await expect(invoiceRow).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), invoiceRow.getByRole("button", { name: `Download ${invoiceNumber}` }).click()]);
  const pdf = (await readFile(await download.path())).toString("latin1");
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf).toContain(SELLER.gstin);
  expect(pdf).toContain(SELLER.legalName);
  expect(pdf).not.toContain("27AAPFU0939F1ZV");

  // A partial payment first, then the balance: the dialog starts at the amount owed.
  await invoiceRow.getByRole("button", { name: "Record payment" }).click();
  let dialog = page.getByRole("dialog");
  const owed = await dialog.getByLabel(/^Amount/).inputValue();
  expect(Number(owed)).toBeGreaterThan(0);
  // More than is owed is refused by the API, shown in the dialog.
  await dialog.getByLabel(/^Amount/).fill(String(Number(owed) + 1));
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog.getByRole("alert").first()).toBeVisible();
  await dialog.getByLabel(/^Amount/).fill("1000");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
  await page.getByRole("row", { name: new RegExp(invoiceNumber.replaceAll("/", "\\/")) }).getByRole("button", { name: "Record payment" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("row", { name: new RegExp(invoiceNumber.replaceAll("/", "\\/")) }).getByRole("button", { name: "Record payment" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Payments" }).click();
  await expect(page.getByRole("row", { name: new RegExp(invoiceNumber.replaceAll("/", "\\/")) })).toHaveCount(2);
  // The 400 for the over-payment is the one handled error.
  expect(errors.filter(handled(400))).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`the agency Owner reads the invoice and its seller, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      await login(page, owner);
      await page.goto("/plan-billing?tab=invoices");
      await expect(page.getByText(invoiceNumber).first()).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await expectNoSideScroll(page);
      // The agency has no platform route.
      const denied = await page.request.get(`${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100/api/v1"}/platform/billing/seller`);
      expect(denied.status()).toBe(403);
      expect(errors.filter((message) => !message.includes("status of 403"))).toEqual([]);
    });
  }
}
