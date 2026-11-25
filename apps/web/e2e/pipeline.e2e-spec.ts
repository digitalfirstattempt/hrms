import { createRequire } from "node:module";
import { resolve } from "node:path";
import { STAGE_LABEL, STAGES, SUBMISSION_ORIGIN_LABEL } from "@fa/shared";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

test("a Manager adds a candidate to the pipeline, moves them by the card menu and sees the stage history", async ({ page }) => {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const candidateName = `Deepa Candidate ${run}`;
  const requirementTitle = `Telecaller ${run}`;
  const [first, next] = STAGES;
  await signInAs(page, "MANAGER");

  // The Manager's own client, an open requirement and a candidate, through the API as the app does.
  // No submission: putting the candidate forward is what the spec drives in the browser.
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  await createApprovedRequirement(page, { clientId: client.id, title: requirementTitle, openings: 1 });
  const fresh = await post("/candidates", { name: candidateName, phone: randomPhone() });
  // Only a candidate whose latest contact is Interested can be put forward (T-2057).
  await post(`/candidates/${fresh.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });

  // The search scopes every column to this candidate, so specs running in parallel don't change the counts.
  await page.goto(`/candidates/pipeline?q=${encodeURIComponent(candidateName)}`);
  // The card's open button also reads the code, requirement and client, so match it by its leading name
  // (the "Move … to another stage" button starts with "Move", so it never matches).
  const cardName = new RegExp(`^${candidateName}`);
  const column = (stage: (typeof STAGES)[number]) => page.getByRole("region", { name: STAGE_LABEL[stage], exact: true });
  await expect(column(first)).toContainText("0 candidates");
  await expect(column(next)).toContainText("0 candidates");

  // Add to pipeline: both pickers search after a short delay, then the candidate starts at the first stage.
  await page.getByRole("button", { name: "Add to pipeline" }).click();
  const addSheet = page.getByRole("dialog", { name: "Add to pipeline" });
  await addSheet.getByRole("searchbox", { name: /Candidate/ }).fill(candidateName);
  await addSheet.getByRole("button", { name: new RegExp(candidateName) }).click();
  await addSheet.getByRole("searchbox", { name: /Requirement/ }).fill(requirementTitle);
  await addSheet.getByRole("button", { name: new RegExp(requirementTitle) }).click();
  await addSheet.getByRole("button", { name: "Add to pipeline" }).click();
  await expect(addSheet).toBeHidden();

  // The detail sheet opens on the new submission, with the first row of its history.
  const detail = page.getByRole("dialog", { name: candidateName, exact: true });
  await expect(detail.getByRole("heading", { name: "Stage history" })).toBeVisible();
  await expect(detail.getByText(`Put forward at ${STAGE_LABEL[first]}`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(column(first)).toContainText("1 candidate");
  await expect(column(first).getByRole("button", { name: cardName })).toBeVisible();
  await expect(column(next)).toContainText("0 candidates");

  // Move by the card menu: pick the next stage, confirm with a note.
  await column(first).getByRole("button", { name: `Move ${candidateName} to another stage` }).click();
  await page.getByRole("menuitem", { name: STAGE_LABEL[next], exact: true }).click();
  const moveDialog = page.getByRole("dialog", { name: `Move ${candidateName}`, exact: true });
  await moveDialog.getByLabel("Note").fill(`Moved in run ${run}`);
  await moveDialog.getByRole("button", { name: "Move", exact: true }).click();
  await expect(moveDialog).toBeHidden();

  // The card changed column and both counts followed.
  await expect(column(first)).toContainText("0 candidates");
  await expect(column(next)).toContainText("1 candidate");
  await expect(column(next).getByRole("button", { name: cardName })).toBeVisible();

  // The history keeps both rows: the first put-forward and the move, with its note.
  await column(next).getByRole("button", { name: cardName }).click();
  await expect(detail.getByText(`${STAGE_LABEL[first]} → ${STAGE_LABEL[next]}`)).toBeVisible();
  await expect(detail.getByText(`Put forward at ${STAGE_LABEL[first]}`)).toBeVisible();
  await expect(detail.getByText(`Moved in run ${run}`)).toBeVisible();
});

test("the Candidates list and the pipeline board link both ways, and a candidate's detail opens the board on them", async ({ page }) => {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const candidateName = `Deepa Candidate ${run}`;
  const otherName = `Deepa Other ${run}`;
  const requirementTitle = `Telecaller ${run}`;
  const [first] = STAGES;
  await signInAs(page, "MANAGER");

  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title: requirementTitle, openings: 2 });
  const candidate = await post("/candidates", { name: candidateName, phone: randomPhone() });
  const other = await post("/candidates", { name: otherName, phone: randomPhone() });
  // Adding to a job needs an Interested contact (T-2057).
  await post(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  // Adding to a job needs an Interested contact (T-2057).
  await post(`/candidates/${other.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  await post("/submissions", { candidateId: other.id, requirementId: requirement.id });

  // One click from the list to the board and one back, from either header.
  await page.goto("/candidates");
  const views = page.getByRole("navigation", { name: "Candidates views" });
  await expect(views.getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page");
  await views.getByRole("link", { name: "Board" }).click();
  await expect(page).toHaveURL(/\/candidates\/pipeline$/);
  await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible();
  await expect(views.getByRole("link", { name: "Board" })).toHaveAttribute("aria-current", "page");
  await views.getByRole("link", { name: "List" }).click();
  await expect(page).toHaveURL(/\/candidates$/);
  await expect(page.getByRole("heading", { name: "Candidates", level: 1 })).toBeVisible();

  // The candidate's detail lists their submission and opens the board on only them.
  await page.getByRole("textbox", { name: "Search candidates" }).fill(candidateName);
  await page.getByRole("textbox", { name: "Search candidates" }).press("Enter");
  await page.getByRole("row").filter({ hasText: candidateName }).getByRole("button", { name: new RegExp(candidateName) }).click();
  const detail = page.getByRole("dialog", { name: candidateName, exact: true });
  await expect(detail.getByRole("heading", { name: "Pipeline" })).toBeVisible();
  await expect(detail.getByText(requirementTitle)).toBeVisible();
  await expect(detail.getByText(STAGE_LABEL[first], { exact: true })).toBeVisible();
  await detail.getByRole("link", { name: "View on the board" }).click();

  await expect(page).toHaveURL(new RegExp(`/candidates/pipeline\\?candidate=${candidate.id}`));
  await expect(page.getByText("Showing only")).toBeVisible();
  const column = page.getByRole("region", { name: STAGE_LABEL[first], exact: true });
  await expect(column.getByRole("button", { name: new RegExp(`^${candidateName}`) })).toBeVisible();
  await expect(column.getByRole("button", { name: new RegExp(`^${otherName}`) })).toHaveCount(0);

  // "Show everyone" drops the filter and keeps the board.
  await page.getByRole("button", { name: "Show everyone" }).click();
  await expect(page).toHaveURL(/\/candidates\/pipeline$/);
  await expect(page.getByText("Showing only")).toBeHidden();
});

/**
 * The database the API uses, through the API package's own `pg` (as `support.e2e-spec.ts` does). Only to date a drop
 * 31 days back: no route backdates a stage move, and the same job opens again only 30 days after a drop (D-1727).
 */
type PgClient = { connect(): Promise<void>; query(sql: string, params?: unknown[]): Promise<unknown>; end(): Promise<void> };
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

/** The theme is chosen before the first page load, as next-themes reads it. */
async function useTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => window.localStorage.setItem("theme", value), theme);
}

/** The page must not scroll sideways: a sheet that overflows at 375px is a layout bug. */
async function expectNoSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow in px").toBeLessThanOrEqual(0);
}

/** A Manager's own client and approved jobs with these titles, and an Interested candidate, through the API. */
async function managerSetup(page: Page, run: string, titles: string[]) {
  await signInAs(page, "MANAGER");
  const post = async (path: string, data: object = {}) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  const jobs: { id: string }[] = [];
  for (const title of titles) jobs.push(await createApprovedRequirement(page, { clientId: client.id, title, openings: 1 }));
  const candidateName = `Deepa Candidate ${run}`;
  const candidate = await post("/candidates", { name: candidateName, phone: randomPhone() });
  // Adding to a job needs an Interested contact (T-2057).
  await post(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
  return { post, jobs, candidate, candidateName };
}

const THEMES = ["light", "dark"] as const;
const SIZES = [["desktop", { width: 1280, height: 900 }], ["375px", { width: 375, height: 812 }]] as const;

for (const theme of THEMES) {
  for (const [label, size] of SIZES) {
    test(`Add to pipeline warns about another live job and blocks the same job again (T-1646, T-1810), ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const jobA = `Cook ${run}`;
      const jobB = `Driver ${run}`;
      const { post, jobs, candidate, candidateName } = await managerSetup(page, run, [jobA, jobB]);
      await post("/submissions", { candidateId: candidate.id, requirementId: jobs[0]!.id });

      await page.goto(`/candidates/pipeline?q=${encodeURIComponent(candidateName)}`);
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      // Waiting for the board data means the page is hydrated before the click.
      await expect(page.getByRole("region", { name: "Interested", exact: true })).toContainText("1 candidate");
      await page.getByRole("button", { name: "Add to pipeline" }).click();
      const sheet = page.getByRole("dialog", { name: "Add to pipeline" });
      await sheet.getByRole("searchbox", { name: /Candidate/ }).fill(candidateName);
      await sheet.getByRole("button", { name: new RegExp(candidateName) }).click();

      // Another job: a warning that names the first one; the button stays on.
      await sheet.getByRole("searchbox", { name: /Requirement/ }).fill(jobB);
      await sheet.getByRole("button", { name: new RegExp(jobB) }).click();
      await expect(sheet.getByText(new RegExp(`Also active for .*${jobA}`))).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Add to pipeline" })).toBeEnabled();
      await expectNoSideScroll(page);

      // The same job again: a block and the button goes off.
      await sheet.getByRole("searchbox", { name: /Requirement/ }).fill(jobA);
      await sheet.getByRole("button", { name: new RegExp(jobA) }).click();
      await expect(sheet.getByText("This candidate is already in the pipeline for this requirement.")).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Add to pipeline" })).toBeDisabled();
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });

    test(`the pipeline sheet lists earlier attempts on the same job (T-1754, T-1810), ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const job = `Cook ${run}`;
      const remark = `Wanted more pay ${run}`;
      const { post, jobs, candidate, candidateName } = await managerSetup(page, run, [job]);
      const first = await post("/submissions", { candidateId: candidate.id, requirementId: jobs[0]!.id });
      await post(`/submissions/${first.id}/move`, { stage: "DROPPED", note: remark });
      // The drop is dated 31 days back, so the same job opens again (D-1727).
      await withDb(async (db) => {
        await db.query(`UPDATE submission_stage_changes SET "createdAt" = now() - interval '31 days' WHERE "submissionId" = $1 AND "toStage" = 'DROPPED'`, [first.id]);
      });
      await post("/submissions", { candidateId: candidate.id, requirementId: jobs[0]!.id });

      await page.goto(`/candidates/pipeline?q=${encodeURIComponent(candidateName)}`);
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      const column = page.getByRole("region", { name: STAGE_LABEL[STAGES[0]], exact: true });
      await expect(column).toContainText("1 candidate");
      const card = column.getByRole("button", { name: new RegExp(`^${candidateName}`) });
      const detail = page.getByRole("dialog", { name: candidateName, exact: true });
      // Retried: before the page hydrates the card opens nothing.
      await expect(async () => {
        await card.click();
        await expect(detail).toBeVisible({ timeout: 1_000 });
      }).toPass();

      // The new attempt's sheet reads the earlier one's log: put forward, then the drop with its remark.
      const earlier = detail.getByRole("region", { name: "Earlier attempts on this job" });
      await expect(earlier).toBeVisible();
      await expect(earlier.getByText(`Put forward at ${STAGE_LABEL[STAGES[0]]}`)).toBeVisible();
      await expect(earlier.getByText(new RegExp(`→ ${STAGE_LABEL.DROPPED}`))).toBeVisible();
      await expect(earlier.getByText(remark)).toBeVisible();
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });

    test(`the source filter keeps staff or partner applications only (T-2339), ${theme}, ${label}`, async ({ page }) => {
      const errors = consoleErrors(page);
      await useTheme(page, theme);
      await page.setViewportSize(size);
      const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const { post, jobs, candidate, candidateName } = await managerSetup(page, run, [`Cook ${run}`]);
      await post("/submissions", { candidateId: candidate.id, requirementId: jobs[0]!.id });
      const column = page.getByRole("region", { name: STAGE_LABEL[STAGES[0]], exact: true });

      // A staff candidate: listed under Staff, not under the dashboard's "View all" filter.
      await page.goto(`/candidates/pipeline?origin=STAFF&q=${encodeURIComponent(candidateName)}`);
      await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^((?!dark).)*$/);
      await expect(column).toContainText("1 candidate");
      await expect(page.getByRole("combobox", { name: "Filter by source" })).toHaveText(SUBMISSION_ORIGIN_LABEL.STAFF);
      await page.goto(`/candidates/pipeline?origin=VENDOR&q=${encodeURIComponent(candidateName)}`);
      await expect(page.getByRole("combobox", { name: "Filter by source" })).toHaveText(SUBMISSION_ORIGIN_LABEL.VENDOR);
      await expect(column).toContainText("0 candidates");
      await expectNoSideScroll(page);
      expect(errors).toEqual([]);
    });
  }
}
