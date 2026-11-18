import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { API_URL } from "./env";
import { signInAs } from "./users";

// Settings > Data migration (T-870, T-1031, T-1033, T-1400): the Owner reads a clients file, maps its columns, checks it with a dry run,
// imports it and downloads the report, then takes a run back with Undo run and imports the file again.
//
// The reconciliation table counts every import of every spec, so the test that checks its numbers needs the import tests to run one
// after another: the file runs serially in one worker. Each test still makes its own file with ids and names unique to the run, so
// none depends on another's data or on the order.
test.describe.configure({ mode: "serial" });

type Made = { fileName: string; ids: string[]; names: string[]; csv: string };

/** A clients file of `count` good rows with ids and names unique to this run, plus an optional row with no name (it fails). */
function clientsFile(label: string, count: number, withBadRow: boolean): Made {
  const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
  const names = Array.from({ length: count }, (_, i) => `Deepa Mover ${label} ${run} ${i + 1}`);
  const ids = names.map((_, i) => `DM-${run}-${i + 1}`);
  const lines = ["Id,Name,City", ...names.map((name, i) => `${ids[i]},${name},Pune`)];
  if (withBadRow) lines.push(`DM-${run}-bad,,Pune`);
  return { fileName: `deepa-clients-${label}-${run}.csv`, ids, names, csv: `${lines.join("\n")}\n` };
}

/** The Data migration section of the Settings page, signed in as the Owner. */
async function openMigration(page: Page) {
  await signInAs(page, "BOSS");
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Data migration" });
  await expect(section.getByRole("heading", { name: "Import a file" })).toBeVisible();
  return section;
}

/** Steps 1 and 2: choose the file, read it, and check the columns the API suggested. */
async function readFileAndMap(page: Page, file: Made, rows: number) {
  const section = page.getByRole("region", { name: "Data migration" });
  // Retried: a file chosen before the page hydrates is not kept, and Read file then does nothing.
  await expect(async () => {
    await section.locator("input[type=file]").setInputFiles({ name: file.fileName, mimeType: "text/csv", buffer: Buffer.from(file.csv) });
    await section.getByRole("button", { name: "Read file" }).click();
    await expect(section).toContainText(`${file.fileName} · Clients · CSV · ${rows} rows`, { timeout: 2_000 });
  }).toPass();
  // The suggested mapping fills the three columns from their headers, with a sample under each field.
  await expect(section.getByRole("combobox", { name: /Id in the old system/ })).toHaveText("Id");
  await expect(section.getByRole("combobox", { name: /Client name/ })).toHaveText("Name");
  await expect(section.getByRole("combobox", { name: "City" })).toHaveText("City");
  await expect(section).toContainText(`For example: ${file.names[0]}`);
  return section;
}

/** Imports a clients file straight through (no dry run) and waits for the finished result. */
async function importFile(page: Page, file: Made, rows: number, added: number) {
  const section = await readFileAndMap(page, file, rows);
  await section.getByRole("button", { name: "Import clients" }).click();
  await expect(section.getByText("Import finished.")).toBeVisible();
  await expect(page.getByText(`${added} rows added, 0 skipped, 0 failed.`)).toBeVisible();
  return section;
}

/** The reconciliation row for Clients as numbers: Imports, Source rows, Added, Skipped, Failed, Linked. */
async function clientTotals(page: Page) {
  const row = page.getByRole("region", { name: "Data migration" }).getByRole("row").filter({ has: page.getByRole("cell", { name: "Clients", exact: true }) });
  await expect(row).toHaveCount(1);
  const cells = (await row.getByRole("cell").allTextContents()).slice(1).map(Number);
  expect(cells).toHaveLength(6);
  const [imports, sourceRows, added, skipped, failed, linked] = cells;
  return { imports, sourceRows, added, skipped, failed, linked };
}

/** The history entry of a file: the newest standing one, or the undone one. */
const historyEntry = (page: Page, fileName: string) => page.getByRole("region", { name: "Data migration" }).getByRole("listitem").filter({ hasText: `Clients: ${fileName}` });

test("the Owner reads a clients file, maps it, dry-runs, imports, downloads the report and sees the reconciliation add up", async ({ page }) => {
  const errors = consoleErrors(page);
  const file = clientsFile("walk", 2, true);
  const section = await openMigration(page);
  const before = await clientTotals(page);

  // Read the file and check the mapping.
  await readFileAndMap(page, file, 3);

  // Dry run: nothing is added, the failed row is named, and the counts add up to the file's rows.
  await section.getByRole("button", { name: "Check rows (dry run)" }).click();
  await expect(section.getByText("Dry run: nothing was added.")).toBeVisible();
  await expect(page.getByText("2 rows ready to import, 0 skipped, 1 failed.")).toBeVisible();
  await expect(section.getByText("2 + 0 + 1 = 3. A skipped row was imported before.")).toBeVisible();
  const failedRow = section.getByRole("row").filter({ hasText: "-bad" });
  await expect(failedRow).toHaveCount(1);
  await expect(failedRow).toContainText("Failed");
  expect((await clientTotals(page)).imports).toBe(before.imports);

  // Import: two rows added, one failed, still adding up.
  await section.getByRole("button", { name: "Import clients" }).click();
  await expect(section.getByText("Import finished.")).toBeVisible();
  await expect(section.getByText("2 + 0 + 1 = 3. A skipped row was imported before.")).toBeVisible();
  await expect(page.getByText("2 rows added, 0 skipped, 1 failed.")).toBeVisible();

  // The report downloads as a CSV with a line for every source row, the failed one with its reason.
  const [download] = await Promise.all([page.waitForEvent("download"), section.getByRole("button", { name: "Download reconciliation report" }).click()]);
  expect(download.suggestedFilename()).toBe("migration-clients-report.csv");
  const report = await readFile(await download.path(), "utf8");
  expect(report).toContain("Id in the old system");
  for (const id of file.ids) expect(report).toContain(`${id},Created`);
  expect(report).toContain("-bad,Failed,Enter the client name.");

  // The imported clients exist, and the history and the reconciliation table took the run in.
  for (const name of file.names) {
    const found = await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(name)}`);
    expect(((await found.json()) as { items: unknown[] }).items).toHaveLength(1);
  }
  const entry = historyEntry(page, file.fileName);
  await expect(entry).toContainText("3 rows: 2 added, 0 skipped, 1 failed");
  await expect(entry.getByRole("button", { name: /Undo run/ })).toBeVisible();
  await expect.poll(() => clientTotals(page)).toEqual({
    imports: before.imports + 1,
    sourceRows: before.sourceRows + 3,
    added: before.added + 2,
    skipped: before.skipped,
    failed: before.failed + 1,
    linked: before.linked + 2,
  });

  // The same file sent again adds nothing twice: both good rows are skipped.
  await section.getByRole("button", { name: "Import another file" }).click();
  await readFileAndMap(page, file, 3);
  await section.getByRole("button", { name: "Import clients" }).click();
  await expect(section.getByText("Import finished.")).toBeVisible();
  await expect(section.getByText("0 + 2 + 1 = 3. A skipped row was imported before.")).toBeVisible();
  await expect.poll(() => clientTotals(page)).toMatchObject({ imports: before.imports + 2, sourceRows: before.sourceRows + 6, added: before.added + 2, skipped: before.skipped + 2, linked: before.linked + 2 });
  expect(errors).toEqual([]);
});

test("the Owner undoes a run with a reason, sees it Undone and imports the same file again", async ({ page }) => {
  const errors = consoleErrors(page);
  const file = clientsFile("undo", 2, false);
  await openMigration(page);
  const section = await importFile(page, file, 2, 2);
  await section.getByRole("button", { name: "Import another file" }).click();

  const entry = historyEntry(page, file.fileName);
  await expect(entry).toHaveCount(1);
  await entry.getByRole("button", { name: `Undo run… Clients: ${file.fileName}` }).click();
  const dialog = page.getByRole("dialog", { name: `Undo the import Clients: ${file.fileName}?` });
  const confirm = dialog.getByRole("button", { name: "Undo run", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Reason").fill("Wrong file, the ids were from the test system.");
  await confirm.click();
  await expect(page.getByText(`Clients: ${file.fileName} undone: 2 records archived.`)).toBeVisible();
  await expect(dialog).toBeHidden();

  // The entry reads Undone with the count, who and why, and has no Undo button left.
  await expect(entry).toContainText("Undone: 2 records archived");
  await expect(entry).toContainText("Wrong file, the ids were from the test system.");
  await expect(entry.getByRole("button", { name: /Undo run/ })).toHaveCount(0);
  // The imported clients are archived, so the list hides them.
  for (const name of file.names) {
    const found = await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(name)}`);
    expect(((await found.json()) as { items: unknown[] }).items).toHaveLength(0);
  }

  // The same file imports again and adds both rows, where without the undo they would be skipped.
  await readFileAndMap(page, file, 2);
  await section.getByRole("button", { name: "Import clients" }).click();
  await expect(section.getByText("Import finished.")).toBeVisible();
  await expect(section.getByText("2 + 0 + 0 = 2. A skipped row was imported before.")).toBeVisible();
  for (const name of file.names) {
    const found = await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(name)}`);
    expect(((await found.json()) as { items: unknown[] }).items).toHaveLength(1);
  }
  expect(errors).toEqual([]);
});

test("an undo is refused in the dialog with the API's sentence when an imported client changed", async ({ page }) => {
  const errors = consoleErrors(page);
  const file = clientsFile("changed", 2, false);
  await openMigration(page);
  const section = await importFile(page, file, 2, 2);
  await section.getByRole("button", { name: "Import another file" }).click();

  // One imported client is edited after the import.
  const found = await page.request.get(`${API_URL}/clients?q=${encodeURIComponent(file.names[0])}`);
  const client = ((await found.json()) as { items: { id: string }[] }).items[0];
  const edited = await page.request.patch(`${API_URL}/clients/${client.id}`, { data: { industry: "Retail" }, headers: { "X-Requested-With": "XMLHttpRequest" } });
  expect(edited.ok(), `edit: ${await edited.text()}`).toBe(true);

  const entry = historyEntry(page, file.fileName);
  await entry.getByRole("button", { name: `Undo run… Clients: ${file.fileName}` }).click();
  const dialog = page.getByRole("dialog", { name: `Undo the import Clients: ${file.fileName}?` });
  await dialog.getByLabel("Reason").fill("Trying anyway.");
  await dialog.getByRole("button", { name: "Undo run", exact: true }).click();

  // The sentence names the client and its old id; the reason stays; the run is still standing.
  await expect(dialog).toContainText(`The client "${file.names[0]}" (old id ${file.ids[0]}) was changed after the import, so it cannot be undone.`);
  await expect(dialog.getByLabel("Reason")).toHaveValue("Trying anyway.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(entry).not.toContainText("Undone");
  await expect(entry.getByRole("button", { name: /Undo run/ })).toBeVisible();
  // The browser logs the handled 409 as a console error; anything else would still fail.
  expect(errors.filter(handled(409))).toEqual([]);
});
