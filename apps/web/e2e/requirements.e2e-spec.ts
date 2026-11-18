import { REQUIREMENT_STATUS_LABEL } from "@fa/shared";
import { expect, test, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { approveClient, createApprovedRequirement, ownerSession } from "./requirements-fixture";
import { signInAs, userFor } from "./users";

/** Search params of the page's current URL, to check what a filter wrote to it. */
const urlParams = (page: Page) => new URL(page.url()).searchParams;

/** Picks an option of a Select by its trigger's label. */
async function choose(page: Page, label: string, option: string) {
  const choice = page.getByRole("option", { name: option, exact: true });
  // The click is retried: before the page hydrates the Select opens nothing.
  await expect(async () => {
    await page.getByRole("combobox", { name: label }).click();
    await expect(choice).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await choice.click();
}

test("a Manager filters the requirements list by client and status", async ({ page }) => {
  const run = Date.now().toString(36);
  await signInAs(page, "MANAGER");

  // Two of the Manager's own clients and their requirements, through the API as the app does.
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const nameA = `Deepa Textiles ${run}`;
  const nameB = `Deepa Logistics ${run}`;
  const clientA = await post("/clients", { name: nameA, managerId: me.id });
  const clientB = await post("/clients", { name: nameB, managerId: me.id });
  await approveClient(clientA.id);
  await approveClient(clientB.id);
  const openA = `Telecaller ${run} open`;
  const holdA = `Accountant ${run} on hold`;
  const openB = `Driver ${run} open`;
  await post("/requirements", { clientId: clientA.id, title: openA, openings: 1, status: "OPEN" });
  // Only the Owner puts a requirement on hold without a request (D-1734).
  const held = await (await ownerSession()).post(`${API_URL}/requirements`, { data: { clientId: clientA.id, title: holdA, openings: 2, status: "ON_HOLD" }, headers: WRITE_HEADERS });
  expect(held.ok(), `/requirements: ${await held.text()}`).toBe(true);
  await post("/requirements", { clientId: clientB.id, title: openB, openings: 3, status: "OPEN" });

  const row = (title: string) => page.getByRole("row", { name: new RegExp(title) });
  // The header row is always there, so N requirements are N + 1 rows.
  const expectRows = (titles: string[]) => expect(page.getByRole("row")).toHaveCount(titles.length + 1);

  await page.goto("/requirements");
  await expect(page.getByRole("heading", { name: "Requirements", level: 1 })).toBeVisible();

  // Client filter: only that client's requirements, and the URL carries the client id.
  await choose(page, "Filter by client", nameA);
  await expect.poll(() => urlParams(page).get("client")).toBe(clientA.id);
  await expectRows([openA, holdA]);
  await expect(row(openA)).toBeVisible();
  await expect(row(holdA)).toBeVisible();
  await expect(row(openB)).toHaveCount(0);

  // Client + status: the URL carries both, one row left.
  await choose(page, "Filter by status", REQUIREMENT_STATUS_LABEL.ON_HOLD);
  await expect.poll(() => urlParams(page).get("status")).toBe("ON_HOLD");
  expect(urlParams(page).get("client")).toBe(clientA.id);
  await expectRows([holdA]);
  await expect(row(holdA)).toBeVisible();
  await expect(row(openA)).toHaveCount(0);

  // A combination with no requirement shows the empty state, not an empty table.
  await choose(page, "Filter by client", nameB);
  await expect.poll(() => urlParams(page).get("client")).toBe(clientB.id);
  expect(urlParams(page).get("status")).toBe("ON_HOLD");
  await expect(page.getByText("No requirements match these filters")).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(0);
});

test("a requirement's sheet keeps who was put on and taken off it (T-208)", async ({ page }) => {
  const run = Date.now().toString(36);
  // The team lead's id first, then back to the Manager who runs the client and assigns.
  await signInAs(page, "TL");
  const tl = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  await signInAs(page, "MANAGER");
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const send = async (method: "post" | "delete", path: string, data?: object) => {
    const response = await page.request[method](`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const client = await send("post", "/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  await approveClient(client.id);
  const title = `Telecaller ${run}`;
  const requirement = await send("post", "/requirements", { clientId: client.id, title, openings: 1 });
  await send("post", `/requirements/${requirement.id}/assignments`, { userId: tl.id });
  await send("delete", `/requirements/${requirement.id}/assignments/${tl.id}`);

  await page.goto("/requirements");
  await page.getByRole("textbox", { name: /Search/ }).fill(title);
  await page.getByRole("textbox", { name: /Search/ }).press("Enter");
  await page.getByRole("button", { name: new RegExp(title) }).click();

  // The person is no longer assigned, but both rows of the trail are there, newest first.
  const history = page.getByRole("region", { name: "Assignment history" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history.getByRole("listitem").first()).toContainText("Removed");
  await expect(history.getByRole("listitem").last()).toContainText("Assigned");
});

test("a Manager picks the client and the team lead by searching (T-719)", async ({ page }) => {
  const run = Date.now().toString(36);
  await signInAs(page, "MANAGER");
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const clientName = `Deepa Textiles ${run}`;
  const created = await page.request.post(`${API_URL}/clients`, { data: { name: clientName, managerId: me.id }, headers: WRITE_HEADERS });
  expect(created.ok(), await created.text()).toBe(true);
  await approveClient(((await created.json()) as { id: string }).id);

  await page.goto("/requirements");
  const sheet = page.getByRole("dialog");
  // The click is retried: before the page hydrates it opens nothing.
  await expect(async () => {
    await page.getByRole("button", { name: "Add requirement" }).first().click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass();

  // The client is found by typing part of its name, not by scrolling a list that stops at 100.
  await sheet.getByRole("searchbox", { name: "Client", exact: true }).fill(clientName);
  await sheet.getByRole("button", { name: new RegExp(clientName) }).click();
  await expect(sheet.getByRole("button", { name: new RegExp(clientName) })).toHaveAttribute("aria-pressed", "true");
  const title = `Telecaller ${run}`;
  await sheet.getByLabel("Job title").fill(title);
  await sheet.getByRole("button", { name: "Add requirement" }).click();

  // The new requirement opens; its assignee is found by searching too.
  await expect(sheet.getByText(title).first()).toBeVisible();
  const tl = userFor("TL").name;
  await sheet.getByRole("searchbox", { name: "Assign a team lead or recruiter" }).fill(tl);
  await sheet.getByRole("button", { name: tl }).first().click();
  await sheet.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(sheet.getByText("Assigned (1)")).toBeVisible();
});

test("the requirement page groups its candidates by stage and opens from the sheet (T-794)", async ({ page }) => {
  const run = Date.now().toString(36);
  await signInAs(page, "MANAGER");
  const send = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await send("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  const title = `Telecaller ${run}`;
  const requirement = await createApprovedRequirement(page, { clientId: client.id, title, openings: 2 });
  const phone = () => `9${Math.floor(Math.random() * 1_000_000_000).toString().padStart(9, "0")}`;
  const names = [`Deepa One ${run}`, `Deepa Two ${run}`];
  for (const name of names) {
    const candidate = await send("/candidates", { name, phone: phone() });
    // Adding to a job needs an Interested contact (T-2057).
    await send(`/candidates/${candidate.id}/contacts`, { channel: "CALL", outcome: "INTERESTED" });
    await send("/submissions", { candidateId: candidate.id, requirementId: requirement.id });
  }
  const second = await (await page.request.get(`${API_URL}/submissions?q=${encodeURIComponent(names[1])}`)).json();
  await send(`/submissions/${second.items[0].id}/move`, { stage: "SCREENING" });

  // From the list: open the sheet, follow Pipeline.
  await page.goto("/requirements");
  await page.getByRole("textbox", { name: /Search/ }).fill(title);
  await page.getByRole("textbox", { name: /Search/ }).press("Enter");
  await page.getByRole("button", { name: new RegExp(title) }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Pipeline" }).click();
  await expect(page).toHaveURL(new RegExp(`/requirements/${requirement.id}$`));

  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  const group = page.getByRole("group", { name: "Filter by stage" });
  await expect(group.getByRole("button", { name: /^All\s*2$/ })).toBeVisible();
  await expect(group.getByRole("button", { name: /^Interested\s*1$/ })).toBeVisible();
  await expect(group.getByRole("button", { name: /^Screening\s*1$/ })).toBeVisible();
  await expect(page.getByText(names[0])).toBeVisible();
  await expect(page.getByText(names[1])).toBeVisible();

  // The stage filter lives in the URL and narrows the list.
  await group.getByRole("button", { name: /^Screening/ }).click();
  await expect.poll(() => urlParams(page).get("stage")).toBe("SCREENING");
  await expect(page.getByText(names[1])).toBeVisible();
  await expect(page.getByText(names[0])).toHaveCount(0);
});
