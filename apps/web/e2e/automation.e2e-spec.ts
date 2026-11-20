import { AUTOMATION_EVENT_LABEL, AUTOMATION_EVENTS } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { consoleErrors } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

// Settings > Workflow automation (T-1002): the Owner is offered every event and a rule on a new one is listed.

test("Owner sees every event and a rule on an invoice issued in the list", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const name = `Deepa invoice rule ${Date.now().toString(36)}`;

  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Workflow automation" });
  await expect(section).toBeVisible();
  const dialog = page.getByRole("dialog");
  // Retried: before the page hydrates the button opens nothing, and a dev-server refresh can close the dialog again
  // before the first field is typed in.
  await expect(async () => {
    if (!(await dialog.isVisible())) await section.getByRole("button", { name: /Add rule/ }).click({ timeout: 2_000 });
    await dialog.getByLabel("Name").fill(name, { timeout: 1_000 });
  }).toPass();
  const options = await dialog.locator("#rule-event").locator("option").allTextContents();
  for (const event of AUTOMATION_EVENTS) expect(options).toContain(AUTOMATION_EVENT_LABEL[event]);
  await expect(dialog.getByLabel("Only when the new stage")).toBeVisible();
  await dialog.locator("#rule-event").selectOption({ label: AUTOMATION_EVENT_LABEL["invoice.issued"] });
  // An event that carries no stage cannot be filtered on it.
  await expect(dialog.getByLabel("Only when the new stage")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  const created = await page.request.post(`${API_URL}/automation-rules`, {
    data: { name, event: "invoice.issued", conditions: [], actions: [{ type: "NOTIFY", userId: me.id, text: "An invoice went out" }] },
    headers: WRITE_HEADERS,
  });
  expect(created.status()).toBe(201);
  const rule = (await created.json()) as { id: string };
  try {
    await page.reload();
    const list = page.getByRole("region", { name: "Workflow automation" });
    await expect(list.getByText(name)).toBeVisible();
    await expect(list.getByText(AUTOMATION_EVENT_LABEL["invoice.issued"]).first()).toBeVisible();
  } finally {
    await page.request.post(`${API_URL}/automation-rules/${rule.id}/archive`, { headers: WRITE_HEADERS });
  }
  expect(errors).toEqual([]);
});

// A rule's Changes (T-2212, D-22154c): each step with the rule before and after it.
test("Owner sees a rule's previous name and status in its Changes", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const name = `Deepa changes rule ${Date.now().toString(36)}`;
  const created = await page.request.post(`${API_URL}/automation-rules`, {
    data: { name, event: "invoice.issued", conditions: [], actions: [{ type: "NOTIFY", userId: me.id, text: "An invoice went out" }] },
    headers: WRITE_HEADERS,
  });
  expect(created.status()).toBe(201);
  const rule = (await created.json()) as { id: string };
  const renamed = `${name} renamed`;
  try {
    const edit = await page.request.patch(`${API_URL}/automation-rules/${rule.id}`, {
      data: { name: renamed, event: "invoice.issued", conditions: [], actions: [{ type: "NOTIFY", userId: me.id, text: "An invoice went out" }] },
      headers: WRITE_HEADERS,
    });
    expect(edit.ok()).toBe(true);
    expect((await page.request.post(`${API_URL}/automation-rules/${rule.id}/pause`, { headers: WRITE_HEADERS })).ok()).toBe(true);

    await page.goto("/settings");
    const section = page.getByRole("region", { name: "Workflow automation" });
    const dialog = page.getByRole("dialog");
    await expect(async () => {
      if (!(await dialog.isVisible())) await section.getByRole("button", { name: `Changes to ${renamed}` }).click({ timeout: 2_000 });
      await expect(dialog.getByRole("heading", { name: `Changes to ${renamed}` })).toBeVisible({ timeout: 1_000 });
    }).toPass();
    const steps = dialog.getByRole("list").first().locator(":scope > li");
    await expect(steps).toHaveCount(3);
    // Newest first: the pause, the rename (with the name before), the creation.
    await expect(steps.nth(0)).toContainText("Paused");
    await expect(steps.nth(0)).toContainText("Active");
    await expect(steps.nth(1)).toContainText("Edited");
    await expect(steps.nth(1)).toContainText(name);
    await expect(steps.nth(1)).toContainText(renamed);
    await expect(steps.nth(2)).toContainText("Created");
  } finally {
    await page.request.post(`${API_URL}/automation-rules/${rule.id}/archive`, { headers: WRITE_HEADERS });
  }
  expect(errors).toEqual([]);
});
