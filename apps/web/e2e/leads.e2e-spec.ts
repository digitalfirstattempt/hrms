import { STAGE_LABEL } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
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
  await post("/requirements", { clientId: client.id, title: requirementTitle, openings: 1 });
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
