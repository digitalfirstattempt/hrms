import { STAGE_LABEL } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { createApprovedRequirement } from "./requirements-fixture";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `8${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

test("a Manager assigns a lead to an open requirement: it becomes a candidate at Interested on the board (T-309)", async ({ page }) => {
  const run = Date.now().toString(36);
  const leadName = `Deepa Lead ${run}`;
  const requirementTitle = `Telecaller ${run}`;
  await signInAs(page, "MANAGER");

  // The Manager's own client, an open requirement and an open lead, through the API as the app does.
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  await createApprovedRequirement(page, { clientId: client.id, title: requirementTitle, openings: 1 });
  await post("/leads", { name: leadName, phone: randomPhone(), source: "NAUKRI" });

  await page.goto(`/leads?q=${encodeURIComponent(leadName)}`);
  await page.getByRole("button", { name: `Assign ${leadName} to a requirement` }).click();
  const sheet = page.getByRole("dialog", { name: "Assign to requirement" });

  // A submit with nothing chosen is refused in the form.
  await sheet.getByRole("button", { name: "Assign to requirement" }).click();
  await expect(sheet.getByText("Choose a requirement.")).toBeVisible();

  // Choose the requirement (the picker searches after a short delay) and assign.
  await sheet.getByRole("searchbox", { name: /Requirement/ }).fill(requirementTitle);
  await sheet.getByRole("button", { name: new RegExp(requirementTitle) }).click();
  await sheet.getByRole("button", { name: "Assign to requirement" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(new RegExp(`${leadName} \\(CAND-\\d+\\) assigned to ${requirementTitle} at ${STAGE_LABEL.INTERESTED}`))).toBeVisible();

  // The lead is now a candidate.
  await expect(page.getByRole("row", { name: new RegExp(leadName) }).getByText(/CAND-\d+/)).toBeVisible();

  // The board shows them at Interested, with the lead-bank note in the stage history.
  await page.getByRole("button", { name: "Open pipeline" }).click();
  await expect(page).toHaveURL(/\/candidates\/pipeline\?candidate=/);
  const interested = page.getByRole("region", { name: STAGE_LABEL.INTERESTED, exact: true });
  const card = interested.getByRole("button", { name: new RegExp(`^${leadName}`) });
  await expect(card).toBeVisible();
  await card.click();
  const detail = page.getByRole("dialog", { name: leadName, exact: true });
  await expect(detail.getByText("Assigned from the lead bank.")).toBeVisible();
});

test("a Manager assigns several selected leads at once; a refused lead is named and the others still go (T-051)", async ({ page }) => {
  // The search below matches the run id, so it must not collide with a spec started in the same millisecond.
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const requirementTitle = `Field sales ${run}`;
  const names = ["A", "B", "C"].map((letter) => `Deepa Bulk ${letter} ${run}`);
  const taken = `Deepa Bulk Taken ${run}`;
  await signInAs(page, "MANAGER");

  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  await createApprovedRequirement(page, { clientId: client.id, title: requirementTitle, openings: 3 });
  for (const name of names) await post("/leads", { name, phone: randomPhone(), source: "NAUKRI" });
  // A lead whose phone a candidate already has: converting it is refused (D-025).
  const takenPhone = randomPhone();
  await post("/candidates", { name: `Deepa Existing ${run}`, phone: takenPhone });
  await post("/leads", { name: taken, phone: takenPhone, source: "REFERRAL" });

  await page.goto(`/leads?q=${encodeURIComponent(run)}`);
  await expect(page.getByRole("row")).toHaveCount(5);
  await page.getByRole("checkbox", { name: "Select all leads on this page" }).check();
  await expect(page.getByText("4 selected")).toBeVisible();
  // Unticking one row leaves the header checkbox half ticked; tick it again.
  await page.getByRole("checkbox", { name: `Select ${names[0]}` }).uncheck();
  await expect(page.getByText("3 selected")).toBeVisible();
  await page.getByRole("checkbox", { name: `Select ${names[0]}` }).check();
  await page.getByRole("button", { name: "Assign to requirement" }).click();

  const sheet = page.getByRole("dialog", { name: "Assign to requirement" });
  await sheet.getByRole("searchbox", { name: /Requirement/ }).fill(requirementTitle);
  await sheet.getByRole("button", { name: new RegExp(requirementTitle) }).click();
  await sheet.getByRole("button", { name: "Assign 4 leads" }).click();

  // Three go through; the taken one is named with the API's reason and stays selected.
  await expect(page.getByText(`3 leads assigned to ${requirementTitle} at ${STAGE_LABEL.INTERESTED}.`)).toBeVisible();
  const refused = sheet.getByRole("listitem").filter({ hasText: taken });
  await expect(refused).toContainText("A candidate with this phone number already exists.");
  await expect(sheet.getByText("1 lead not assigned")).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("1 selected")).toBeVisible();
  for (const name of names) await expect(page.getByRole("row", { name: new RegExp(name) }).getByText(/CAND-\d+/)).toBeVisible();

  // The board shows the three at Interested.
  await page.goto(`/candidates/pipeline?q=${encodeURIComponent(run)}`);
  const interested = page.getByRole("region", { name: STAGE_LABEL.INTERESTED, exact: true });
  for (const name of names) await expect(interested.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
  await expect(interested.getByRole("button", { name: new RegExp(`^${taken}`) })).toHaveCount(0);
});

test("in an 800px window the Assign button stays in view while the table is wider than its card (T-052)", async ({ page }) => {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const leadName = `Deepa Wide ${run}`;
  await page.setViewportSize({ width: 800, height: 700 });
  await signInAs(page, "MANAGER");
  const response = await page.request.post(`${API_URL}/leads`, {
    data: { name: leadName, phone: randomPhone(), source: "LINKEDIN", skills: "Field sales, BFSI, relationship management, CASA", location: "Gurugram, Haryana", experienceMonths: 30 },
    headers: WRITE_HEADERS,
  });
  expect(response.ok(), await response.text()).toBe(true);

  await page.goto(`/leads?q=${encodeURIComponent(run)}`);
  const assign = page.getByRole("button", { name: `Assign ${leadName} to a requirement` });
  await expect(assign).toBeInViewport({ ratio: 1 });
  // The table does scroll sideways (so the check above means the column is pinned, not that it fits).
  const container = page.locator('[data-slot="table-container"]');
  expect(await container.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});

test("the Channels view lists every source with the API's counts and links a channel to its leads (T-771)", async ({ page }) => {
  const run = Date.now().toString(36);
  await signInAs(page, "MANAGER");
  const response = await page.request.post(`${API_URL}/leads`, { data: { name: `Deepa Lead ${run}`, phone: randomPhone(), source: "WALK_IN" }, headers: WRITE_HEADERS });
  expect(response.ok(), await response.text()).toBe(true);

  await page.goto("/leads");
  await page.getByRole("link", { name: "Channels" }).click();
  await expect(page).toHaveURL(/\/leads\/channels$/);
  await expect(page.getByRole("heading", { name: "Sourcing channels" })).toBeVisible();

  // Every source has a row; Walk-in shows what the API counts for it, at least the lead just added.
  const body = (await (await page.request.get(`${API_URL}/leads/channels`)).json()) as { items: { source: string; leads: number }[] };
  const walkIn = body.items.find((row) => row.source === "WALK_IN");
  expect(walkIn?.leads).toBeGreaterThanOrEqual(1);
  const row = page.getByRole("row", { name: /^Walk-in / });
  await expect(row.getByRole("cell").nth(1)).toHaveText(String(walkIn?.leads));
  await expect(page.getByRole("row", { name: /^Naukri / })).toBeVisible();

  // A channel name opens the lead list filtered to that source.
  await row.getByRole("link", { name: "Walk-in" }).click();
  await expect(page).toHaveURL(/\/leads\?source=WALK_IN$/);
});
