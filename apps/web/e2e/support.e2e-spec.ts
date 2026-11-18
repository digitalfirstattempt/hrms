import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { API_URL } from "./env";
import { login, signInAs } from "./users";

// Support desk (T-1543, F-095, D-700): an agency Owner raises a request, the platform operator takes, assigns and resolves
// it, and the agency reads the answer. A second agency's person never sees it, and a Manager of the same agency sees only
// their own requests. The seeded Owner is the platform operator.

// No agency API creates a customer agency without an emailed link, so the spec adds two agencies, their people and an
// active subscription straight to the database the API uses (through the API package's own `pg` and `argon2`), and removes them after.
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
const agencyA = { id: randomUUID(), name: `Deepa Support Agency A ${runId}` };
const agencyB = { id: randomUUID(), name: `Deepa Support Agency B ${runId}` };
const person = (key: string) => ({ id: randomUUID(), name: `Deepa ${key}`, email: `deepa.support.${key.toLowerCase()}.${runId}@agency.test`, password: randomBytes(12).toString("base64url") });
const ownerA = person("OwnerA");
const managerA = person("ManagerA");
const ownerB = person("OwnerB");
const subject = `Move us to the yearly plan ${runId}`;
const secondSubject = `Add a logo slot ${runId}`;

test.beforeAll(async () => {
  const argon2 = createRequire(resolve(__dirname, "../../api/package.json"))("argon2") as { hash(text: string): Promise<string> };
  await withDb(async (db) => {
    const plan = await db.query(`select id, "monthlyPaise" from subscription_plans where code = 'STARTER'`);
    for (const agency of [agencyA, agencyB]) {
      await db.query(`insert into agencies (id, name, "updatedAt") values ($1, $2, now())`, [agency.id, agency.name]);
      await db.query(
        `insert into agency_subscriptions (id, "agencyId", "planId", interval, status, "pricePaise", "currentPeriodStart", "currentPeriodEnd", "updatedAt")
         values ($1, $2, $3, 'MONTHLY', 'ACTIVE', $4, now() - interval '1 day', now() + interval '29 days', now())`,
        [randomUUID(), agency.id, plan.rows[0].id, plan.rows[0].monthlyPaise],
      );
    }
    for (const [who, role, agency, boss] of [
      [ownerA, "BOSS", agencyA, null],
      [managerA, "MANAGER", agencyA, ownerA.id],
      [ownerB, "BOSS", agencyB, null],
    ] as const) {
      await db.query(`insert into users (id, name, email, role, "passwordHash", "agencyId", "reportsToId", "updatedAt") values ($1, $2, $3, $4::"Role", $5, $6, $7, now())`, [
        who.id,
        who.name,
        who.email,
        role,
        await argon2.hash(who.password),
        agency.id,
        boss,
      ]);
    }
  });
});

test.afterAll(async () => {
  await withDb(async (db) => {
    const agencies = [agencyA.id, agencyB.id];
    await db.query(`delete from support_request_changes where "requestId" in (select id from support_requests where "agencyId" = any($1))`, [agencies]);
    await db.query(`delete from support_requests where "agencyId" = any($1)`, [agencies]);
    await db.query(`delete from agency_subscriptions where "agencyId" = any($1)`, [agencies]);
    await db.query(`delete from user_sessions where "userId" = any($1)`, [[ownerA.id, managerA.id, ownerB.id]]);
    await db.query(`delete from users where "agencyId" = any($1)`, [agencies]);
    await db.query(`delete from agencies where id = any($1)`, [agencies]);
  });
});

async function useTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => window.localStorage.setItem("theme", value), theme);
}

/** The page must not scroll sideways: a wide table or sheet that overflows at 375px is a layout bug. */
async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}

test.describe.configure({ mode: "serial" });

test("an agency Owner raises a request, with the form checked first", async ({ page }) => {
  const errors = consoleErrors(page);
  await login(page, ownerA);
  await page.goto("/support");
  await expect(page.getByText("No requests yet")).toBeVisible();
  // The agency has no platform inbox.
  await expect(page.getByRole("link", { name: "Platform inbox" })).toHaveCount(0);
  await page.getByRole("button", { name: "New request" }).click();
  const sheet = page.getByRole("dialog", { name: "New support request" });
  // Empty form: the browser stops it, nothing is sent.
  await sheet.getByRole("button", { name: "Send request" }).click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Subject")).toBeFocused();
  await sheet.getByLabel("Subject").fill(subject);
  await sheet.getByLabel("What do you need").fill("We would like to move to the yearly plan from next month.");
  await sheet.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByText("Request sent.")).toBeVisible();
  // The new request opens at once, with the first history step.
  const request = page.getByRole("dialog", { name: subject });
  await expect(request.getByRole("list", { name: "Request history" }).getByText("Raised")).toBeVisible();
  await expect(request.getByRole("button", { name: "Withdraw request" })).toBeVisible();
  // The agency never sees platform-only controls.
  await expect(request.getByRole("button", { name: "Take it" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("row", { name: new RegExp(subject) })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a request can be withdrawn and stays final", async ({ page }) => {
  const errors = consoleErrors(page);
  await login(page, ownerA);
  await page.goto("/support");
  await page.getByRole("button", { name: "New request" }).click();
  const sheet = page.getByRole("dialog", { name: "New support request" });
  await sheet.getByLabel("Subject").fill(secondSubject);
  await sheet.getByLabel("What do you need").fill("Never mind soon.");
  await sheet.getByRole("button", { name: "Send request" }).click();
  const request = page.getByRole("dialog", { name: secondSubject });
  await request.getByRole("button", { name: "Withdraw request" }).click();
  await request.getByLabel("Note").fill("Raised by mistake.");
  await request.getByRole("button", { name: "Withdraw request" }).last().click();
  await expect(page.getByText("Request withdrawn.")).toBeVisible();
  await expect(request.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);
  await expect(request.getByRole("region", { name: "How it ended" }).getByText("Raised by mistake.")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the platform operator takes, assigns and resolves it", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  await page.goto("/support?view=platform");
  await page.getByLabel("Search requests").fill(subject);
  await page.getByLabel("Search requests").press("Enter");
  const row = page.getByRole("row", { name: new RegExp(subject) });
  await expect(row).toContainText(agencyA.name);
  await row.getByRole("button", { name: /^Open request/ }).click();
  const request = page.getByRole("dialog", { name: subject });
  await expect(request.getByText("Nobody has it yet")).toBeVisible();
  await request.getByRole("button", { name: "Take it" }).click();
  await expect(page.getByText("Request taken.")).toBeVisible();
  await expect(request.getByRole("button", { name: "Take it" })).toHaveCount(0);

  // Assign, then resolve with the note required.
  await request.getByRole("button", { name: "Assign", exact: true }).click();
  // Taking it also assigned it to the operator, so saving the same person is the API's sentence in the form.
  // Retried: a save sent before the form has its current person loaded sends nothing; saving the same person again is
  // the same handled 409, so a second try changes nothing.
  await expect(async () => {
    await request.getByRole("button", { name: "Save assignment" }).click({ timeout: 2_000 });
    await expect(request.getByRole("alert").filter({ hasText: "already has this person" })).toBeVisible({ timeout: 3_000 });
  }).toPass();
  await request.getByLabel("Give it to").click();
  await page.getByRole("option", { name: "Nobody" }).click();
  await request.getByRole("button", { name: "Save assignment" }).click();
  await expect(page.getByText("Assignment saved.")).toBeVisible();
  await expect(request.getByText("Nobody has it yet")).toBeVisible();
  await expect(request.getByText("Taken back")).toBeVisible();
  await request.getByRole("button", { name: "Resolve or close" }).click();
  await request.getByRole("button", { name: "Record outcome" }).click();
  // Empty note: the browser stops it.
  await expect(request.getByLabel("Note to the agency")).toBeFocused();
  await request.getByLabel("Note to the agency").fill("Switched to the yearly plan from the next period.");
  await request.getByRole("button", { name: "Record outcome" }).click();
  await expect(page.getByText("Request resolved.")).toBeVisible();
  await expect(request.getByRole("button", { name: "Resolve or close" })).toHaveCount(0);
  await expect(request.getByText("Switched to the yearly plan from the next period.").first()).toBeVisible();
  // The 409 for assigning the same person twice is the one handled error.
  expect(errors.filter(handled(409))).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`the agency reads the answer without platform names, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      await login(page, ownerA);
      await page.goto("/support");
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await page.getByRole("row", { name: new RegExp(subject) }).getByRole("button", { name: /^Open request/ }).click();
      const request = page.getByRole("dialog", { name: subject });
      await expect(request.getByText("Switched to the yearly plan from the next period.").first()).toBeVisible();
      // Resolved is final: no step is offered, and no operator is named.
      await expect(request.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);
      await expect(request.getByText("Given to")).toHaveCount(0);
      await expect(request.getByText(/^With /)).toHaveCount(0);
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });
  }
}

test("a second agency's person sees none of it, and no platform route", async ({ page }) => {
  const errors = consoleErrors(page);
  await login(page, ownerB);
  await page.goto("/support");
  await expect(page.getByText("No requests yet")).toBeVisible();
  // The platform view is not offered, and asking for it in the URL still shows only the agency's own list.
  await expect(page.getByRole("link", { name: "Platform inbox" })).toHaveCount(0);
  await page.goto("/support?view=platform");
  await expect(page.getByText(agencyA.name)).toHaveCount(0);
  await expect(page.getByText(subject)).toHaveCount(0);
  const denied = await page.request.get(`${API_URL}/platform/support-requests`);
  expect(denied.status()).toBe(403);
  expect(errors.filter(handled(403))).toEqual([]);
});

test("a Manager of the same agency sees only their own requests", async ({ page }) => {
  const errors = consoleErrors(page);
  await login(page, managerA);
  await page.goto("/support");
  await expect(page.getByText("No requests yet")).toBeVisible();
  await expect(page.getByText(subject)).toHaveCount(0);
  expect(errors).toEqual([]);
});
