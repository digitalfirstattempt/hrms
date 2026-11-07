import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { signInAs } from "./users";

// Usage analytics (T-829, F-096, T-1601): the agency Owner's page and the platform operator's list with its drill-down,
// in light and dark mode and at 375px. The seeded Owner is the platform operator, so one login reads both pages.

// The platform list shows customer agencies only, and no agency API creates one without an emailed link, so the spec
// adds one row straight to the database the API uses (through the API package's own `pg`) and removes it afterwards.
type PgClient = { connect(): Promise<void>; query(sql: string, params: unknown[]): Promise<unknown>; end(): Promise<void> };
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

const agencyId = randomUUID();
const agencyName = `Deepa Usage Agency ${agencyId.slice(0, 8)}`;

test.beforeAll(async () => {
  await withDb(async (db) => {
    await db.query(`insert into agencies (id, name, "updatedAt") values ($1, $2, now())`, [agencyId, agencyName]);
  });
});

test.afterAll(async () => {
  await withDb(async (db) => {
    await db.query(`delete from agencies where id = $1`, [agencyId]);
  });
});

const MODULES_HEADING = /Feature adoption, last \d+ days/;

async function useTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => window.localStorage.setItem("theme", value), theme);
}

/** The page must not scroll sideways: a wide table or bar chart that overflows at 375px is a layout bug. */
async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}

async function expectPanel(page: Page) {
  await expect(page.getByRole("heading", { name: /^Plan use/, level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "AI and API calls by month", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: MODULES_HEADING, level: 2 })).toBeVisible();
  await expect(page.getByText("Seats", { exact: true }).first()).toBeVisible();
  // Six months of bars for each counter, the figure printed under each.
  await expect(page.getByRole("list", { name: /^AI requests/ }).getByRole("listitem")).toHaveCount(6);
  await expect(page.getByRole("list", { name: /^API calls/ }).getByRole("listitem")).toHaveCount(6);
  // One row per module, each marked In use or Not used.
  const rows = page.getByRole("table").last().getByRole("row");
  expect(await rows.count()).toBeGreaterThan(2);
  await expect(page.getByText(/^(In use|Not used)$/).first()).toBeVisible();
}

for (const theme of ["light", "dark"] as const) {
  for (const [label, size] of [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const) {
    test(`Owner reads usage analytics, ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      await signInAs(page, "BOSS");
      await page.goto("/usage-analytics");
      await expect(page.getByRole("heading", { name: "Usage analytics", level: 1 })).toBeVisible();
      await expectPanel(page);
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });
  }
}

test("platform operator lists agencies, searches, and drills into one and back", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  await page.goto("/platform-usage");
  await expect(page.getByRole("heading", { name: "Agency usage", level: 1 })).toBeVisible();

  const table = page.getByRole("table");
  const search = page.getByLabel("Search agencies");
  await search.fill(agencyName);
  await search.press("Enter");
  const row = table.getByRole("row", { name: new RegExp(agencyName) });
  await expect(row).toBeVisible();

  // A search that matches nothing shows the empty state, and searching again brings the agency back.
  await search.fill("zzz-no-such-agency");
  await search.press("Enter");
  await expect(page.getByText("No agencies found")).toBeVisible();
  await expect(page).toHaveURL(/q=zzz-no-such-agency/);
  await search.fill(agencyName);
  await search.press("Enter");
  await expect(row).toBeVisible();

  // Drill-down: the agency's own panel, its name, the agency in the URL; "All agencies" returns to the list.
  await row.getByRole("button", { name: "Details" }).click();
  await expect(page).toHaveURL(new RegExp(`agency=${agencyId}`));
  await expect(page.getByRole("button", { name: "All agencies" })).toBeVisible();
  await expect(page.getByRole("heading", { name: agencyName, level: 2 })).toBeVisible();
  await expectPanel(page);
  await page.getByRole("button", { name: "All agencies" }).click();
  await expect(page).not.toHaveURL(/agency=/);
  await expect(page.getByLabel("Search agencies")).toBeVisible();
  expect(errors).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  test(`platform usage list and drill-down fit 375px, ${theme}`, async ({ page }) => {
    const errors = consoleErrors(page);
    await useTheme(page, theme);
    await page.setViewportSize({ width: 375, height: 812 });
    await signInAs(page, "BOSS");
    await page.goto(`/platform-usage?q=${encodeURIComponent(agencyName)}`);
    await expect(page.getByRole("heading", { name: "Agency usage", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Details" })).toBeVisible();
    await expectNoSideScroll(page);
    await page.getByRole("button", { name: "Details" }).click();
    await expectPanel(page);
    await expectNoSideScroll(page);
    expect(errors).toEqual([]);
  });
}

test("an unknown agency in the drill-down URL shows an error, not a crash", async ({ page }) => {
  await signInAs(page, "BOSS");
  await page.goto("/platform-usage?agency=00000000-0000-4000-8000-0000000000ff");
  await expect(page.getByRole("heading", { name: "Agency usage", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "All agencies" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Plan use/ })).toHaveCount(0);
});

test("a Manager is told they have no access to either page and does not see them in the menu", async ({ page }) => {
  await signInAs(page, "MANAGER");
  for (const path of ["/usage-analytics", "/platform-usage"]) {
    await page.goto(path);
    await expect(page.getByText("No access").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Plan use/ })).toHaveCount(0);
  }
  await page.goto("/");
  const nav = page.getByRole("navigation");
  await expect(nav.getByRole("link", { name: "Usage analytics" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Agency usage" })).toHaveCount(0);
});
