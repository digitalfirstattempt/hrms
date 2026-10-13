import { REQUIREMENT_STATUS_LABEL } from "@fa/shared";
import { expect, test, type Page } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

/** Search params of the page's current URL, to check what a filter wrote to it. */
const urlParams = (page: Page) => new URL(page.url()).searchParams;

/** Picks an option of a Select by its trigger's label. */
async function choose(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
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
  const openA = `Telecaller ${run} open`;
  const holdA = `Accountant ${run} on hold`;
  const openB = `Driver ${run} open`;
  await post("/requirements", { clientId: clientA.id, title: openA, openings: 1, status: "OPEN" });
  await post("/requirements", { clientId: clientA.id, title: holdA, openings: 2, status: "ON_HOLD" });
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
