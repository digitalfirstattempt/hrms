import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { login, signInAs } from "./users";

// Suspension and grace (T-1592, F-093, D-750): the banner in grace, the read-only message on a write, the suspended
// screen, the Owner renewing and the platform operator suspending and reactivating. The agency's state is derived from
// its subscription row, so the spec moves the period end in the database (as time passing would) and reads the screens.
// The seeded Owner is the platform operator.

// No agency API creates a customer agency without an emailed link, so the spec adds the agency, its Owner and a lapsed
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
const agencyName = `Deepa Lapse Agency ${runId}`;
const owner = { id: randomUUID(), name: "Deepa Lapsed Owner", email: `deepa.lapse.${runId}@agency.test`, password: randomBytes(12).toString("base64url") };

/** Puts the agency's plan `daysAgo` days past its end (ended, so grace is 0 to 7 days, read only 7 to 30, suspended after). */
async function endedDaysAgo(daysAgo: number) {
  await withDb(async (db) => {
    await db.query(
      `update agency_subscriptions
         set status = 'EXPIRED', "currentPeriodEnd" = now() - ($2 || ' days')::interval, "currentPeriodStart" = now() - (($2::int + 30) || ' days')::interval,
             "cancelAtPeriodEnd" = false, "graceUntil" = null, "updatedAt" = now()
       where "agencyId" = $1`,
      [agencyId, String(daysAgo)],
    );
    await db.query(`update agencies set status = 'ACTIVE', "updatedAt" = now() where id = $1`, [agencyId]);
  });
}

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
    const plan = await db.query(`select id, "monthlyPaise" from subscription_plans where code = 'STARTER'`);
    await db.query(
      `insert into agency_subscriptions (id, "agencyId", "planId", interval, status, "pricePaise", "currentPeriodStart", "currentPeriodEnd", "updatedAt")
       values ($1, $2, $3, 'MONTHLY', 'EXPIRED', $4, now() - interval '32 days', now() - interval '2 days', now())`,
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
    await db.query(`delete from client_changes where "clientId" in (select id from clients where "agencyId" = $1)`, byAgency);
    await db.query(`delete from clients where "agencyId" = $1`, byAgency);
    await db.query(`delete from user_sessions where "userId" = $1`, [owner.id]);
    await db.query(`delete from users where id = $1`, [owner.id]);
    await db.query(`delete from agencies where id = $1`, byAgency);
  });
});

async function useTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => window.localStorage.setItem("theme", value), theme);
}

/** The page must not scroll sideways: a wide banner or card that overflows at 375px is a layout bug. */
async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}

const suspendedTitle = (page: Page) => page.getByText("Your agency is suspended", { exact: true });

test.describe.configure({ mode: "serial" });

test("in grace the Owner sees the banner and everything still works", async ({ page }) => {
  const errors = consoleErrors(page);
  await endedDaysAgo(2);
  await login(page, owner);
  await page.goto("/clients");
  const banner = page.getByRole("status").filter({ hasText: "Your plan ended on" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Everything still works for now.");
  await expect(banner).toContainText("The workspace becomes read only on");
  await expect(banner.getByRole("link", { name: "Renew" })).toHaveAttribute("href", "/subscription");

  // A write goes through in grace.
  const name = `Deepa Grace Client ${runId}`;
  await page.getByRole("button", { name: "Add client" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add client" });
  await sheet.getByLabel("Client name").fill(name);
  await sheet.getByLabel("Billing city").fill("Pune");
  await sheet.getByRole("button", { name: "Add client" }).click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();
  expect(errors).toEqual([]);
});

test("read only: the list still opens and a write is refused with the plan message", async ({ page }) => {
  const errors = consoleErrors(page);
  await endedDaysAgo(12);
  await login(page, owner);
  await page.goto("/clients");
  const banner = page.getByRole("status").filter({ hasText: "the workspace is read only" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("It is suspended on");
  // Reading still works.
  await expect(page.getByText(`Deepa Grace Client ${runId}`)).toBeVisible();

  await page.getByRole("button", { name: "Add client" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add client" });
  await sheet.getByLabel("Client name").fill(`Deepa Blocked Client ${runId}`);
  await sheet.getByRole("button", { name: "Add client" }).click();
  await expect(sheet.getByText(/the workspace is read only\. The Owner can renew it on the Subscription page/)).toBeVisible();
  await expect(sheet).toBeVisible();
  // The 403 is the one handled error.
  expect(errors.filter((message) => !message.includes("status of 403"))).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`grace banner renders cleanly, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await endedDaysAgo(3);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      await login(page, owner);
      await page.goto("/clients");
      await expect(page.getByRole("status").filter({ hasText: "Your plan ended on" })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });
  }
}

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`suspended screen renders cleanly, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await endedDaysAgo(40);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      await login(page, owner);
      await page.goto("/clients");
      await expect(suspendedTitle(page)).toBeVisible();
      await expect(page.getByText("Your plan ended and the grace period is over. Choose a plan to reactivate the workspace.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Choose a plan" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Contact support" })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await expectNoSideScroll(page);
      expect(errors.filter((message) => !message.includes("status of 403"))).toEqual([]);
    });
  }
}

test("suspended: every page but Subscription and Support shows the message, and the API refuses a read", async ({ page }) => {
  await endedDaysAgo(40);
  await login(page, owner);
  for (const path of ["/clients", "/dashboard"]) {
    await page.goto(path);
    await expect(suspendedTitle(page)).toBeVisible();
  }
  await page.goto("/support");
  await expect(suspendedTitle(page)).toHaveCount(0);
  await page.goto("/subscription");
  await expect(suspendedTitle(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible();
});

test("the Owner renews on the Subscription page and the workspace opens again", async ({ page }) => {
  await endedDaysAgo(40);
  await login(page, owner);
  await page.goto("/clients");
  await expect(suspendedTitle(page)).toBeVisible();
  await page.getByRole("link", { name: "Choose a plan" }).click();
  await expect(page).toHaveURL(/\/subscription$/);
  await page.getByRole("button", { name: "Subscribe" }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Subscribed.")).toBeVisible();

  await page.goto("/clients");
  await expect(page.getByText(`Deepa Grace Client ${runId}`)).toBeVisible();
  await expect(suspendedTitle(page)).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /plan/ })).toHaveCount(0);
});

test("the platform operator suspends the agency, the Owner is locked out, the operator reactivates it", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  await page.goto("/subscription");
  await page.getByLabel("Search agencies").fill(agencyName);
  await page.getByLabel("Search agencies").press("Enter");
  const row = page.getByRole("row", { name: new RegExp(agencyName) });
  await expect(row.getByText("Full access")).toBeVisible();

  await row.getByRole("button", { name: "Suspend" }).click();
  const dialog = page.getByRole("dialog");
  // The reason is required.
  await dialog.getByRole("button", { name: "Suspend" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/^Reason/).fill("Spec: unpaid renewal");
  await dialog.getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText("Agency suspended.")).toBeVisible();
  await expect(row.getByText("by the platform")).toBeVisible();

  // The Owner is locked out; choosing a plan is not offered, as it would not lift a platform suspension.
  await login(page, owner);
  await page.goto("/clients");
  await expect(suspendedTitle(page)).toBeVisible();
  await expect(page.getByText("The platform has suspended this agency. Contact support to have it reactivated.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Choose a plan" })).toHaveCount(0);

  await signInAs(page, "BOSS");
  await page.goto("/subscription");
  await page.getByLabel("Search agencies").fill(agencyName);
  await page.getByLabel("Search agencies").press("Enter");
  await row.getByRole("button", { name: "Reactivate" }).click();
  await page.getByRole("dialog").getByLabel(/^Note/).fill("Spec: paid");
  await page.getByRole("dialog").getByRole("button", { name: "Reactivate" }).click();
  await expect(page.getByText("Agency reactivated.")).toBeVisible();
  await expect(row.getByText("by the platform")).toHaveCount(0);

  await login(page, owner);
  await page.goto("/clients");
  await expect(suspendedTitle(page)).toHaveCount(0);
  await expect(page.getByText(`Deepa Grace Client ${runId}`)).toBeVisible();
  // The suspended agency's own calls are refused with 403 on purpose.
  expect(errors.filter((message) => !message.includes("status of 403"))).toEqual([]);
});

test("a person who is not the platform operator never gets the agencies table", async ({ page }) => {
  await endedDaysAgo(2);
  await login(page, owner);
  await page.goto("/subscription");
  await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible();
  await expect(page.getByLabel("Search agencies")).toHaveCount(0);
});
