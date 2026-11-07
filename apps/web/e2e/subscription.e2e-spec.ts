import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { login, signInAs } from "./users";

// Subscription page (T-1522, F-090, D-680): a fresh agency's Owner starts on the trial, subscribes, upgrades, schedules a
// downgrade at renewal, cancels and resumes. The agency and its Owner are added straight to the database the API uses
// (no agency API creates a customer agency without an emailed link) and removed after; opening the page starts the trial.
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
const owner = { id: randomUUID(), name: "Deepa Plan Owner", email: `deepa.plan.${runId}@agency.test`, password: randomBytes(12).toString("base64url") };

test.beforeAll(async () => {
  const argon2 = createRequire(resolve(__dirname, "../../api/package.json"))("argon2") as { hash(text: string): Promise<string> };
  const passwordHash = await argon2.hash(owner.password);
  await withDb(async (db) => {
    await db.query(`insert into agencies (id, name, "updatedAt") values ($1, $2, now())`, [agencyId, `Deepa Plan Agency ${runId}`]);
    await db.query(`insert into users (id, name, email, role, "passwordHash", "agencyId", "updatedAt") values ($1, $2, $3, 'BOSS', $4, $5, now())`, [
      owner.id,
      owner.name,
      owner.email,
      passwordHash,
      agencyId,
    ]);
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

const planCard = (page: Page, name: string) =>
  page.locator('[data-slot="card"]').filter({ has: page.locator('[data-slot="card-title"]', { hasText: new RegExp(`^${name}$`) }) });
const currentCard = (page: Page) => page.locator('[data-slot="card"]').first();

async function useTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => window.localStorage.setItem("theme", value), theme);
}

test.describe.configure({ mode: "serial" });

test("the Owner walks the whole lifecycle", async ({ page }) => {
  const errors = consoleErrors(page);
  await login(page, owner);
  await page.goto("/subscription");
  await expect(page.getByRole("heading", { name: "Subscription", level: 1 })).toBeVisible();
  // Opening the page starts the free trial; Subscribe is offered on every plan.
  await expect(currentCard(page).getByText("Trial", { exact: true })).toBeVisible();
  await expect(currentCard(page)).toContainText("Your free trial ends on");
  await expect(page.getByRole("button", { name: "Subscribe" })).toHaveCount(3);
  // A person who is not the platform operator never gets the agencies table.
  await expect(page.getByLabel("Search agencies")).toHaveCount(0);

  // Back leaves the trial untouched; then subscribe to Starter.
  await planCard(page, "Starter").getByRole("button", { name: "Subscribe" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Back" }).click();
  await expect(currentCard(page).getByText("Trial", { exact: true })).toBeVisible();
  await planCard(page, "Starter").getByRole("button", { name: "Subscribe" }).click();
  await expect(page.getByRole("dialog")).toContainText("It starts today.");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Subscribed.")).toBeVisible();
  await expect(currentCard(page).getByText("Active", { exact: true })).toBeVisible();
  await expect(currentCard(page)).toContainText("Renews on");
  await expect(planCard(page, "Starter").getByRole("button", { name: "Current plan" })).toBeDisabled();

  // Upgrade to Scale applies now.
  await planCard(page, "Scale").getByRole("button", { name: "Upgrade" }).click();
  await expect(page.getByRole("dialog")).toContainText("a new billing period begins");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Plan updated.")).toBeVisible();
  await expect(planCard(page, "Scale").getByRole("button", { name: "Current plan" })).toBeDisabled();

  // Downgrade waits for renewal.
  await planCard(page, "Growth").getByRole("button", { name: "Switch at renewal" }).click();
  await expect(page.getByRole("dialog")).toContainText("You keep your current plan until");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/At your next renewal this changes to Growth/)).toBeVisible();
  await expect(planCard(page, "Scale").getByRole("button", { name: "Keep this plan" })).toBeEnabled();

  // Cancel, then resume.
  await currentCard(page).getByRole("button", { name: "Cancel subscription" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Yes, cancel" }).click();
  await expect(page.getByText("Cancellation scheduled.")).toBeVisible();
  await expect(currentCard(page)).toContainText("Cancelled. You keep access until");
  await currentCard(page).getByRole("button", { name: "Keep my subscription" }).click();
  await expect(page.getByText("Cancellation withdrawn.")).toBeVisible();
  await expect(currentCard(page)).toContainText("Renews on");

  // Every step is in the history.
  const history = page.locator("section[aria-labelledby='history-heading']");
  for (const label of ["Subscribed", "Upgraded", "Plan change scheduled for renewal"]) {
    await expect(history.getByText(label, { exact: true }).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("the seeded Owner is the platform operator and gets the agencies table", async ({ page }) => {
  await signInAs(page, "BOSS");
  await page.goto("/subscription");
  await expect(page.getByLabel("Search agencies")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`page renders cleanly, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      await login(page, owner);
      await page.goto("/subscription");
      await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
      expect(errors).toEqual([]);
    });
  }
}
