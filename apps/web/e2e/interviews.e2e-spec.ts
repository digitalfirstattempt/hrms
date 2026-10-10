import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

test("a Manager schedules an interview for today and sees it on the dashboard", async ({ page }) => {
  const run = Date.now().toString(36);
  const candidateName = `Deepa Candidate ${run}`;
  await signInAs(page, "MANAGER");

  // A candidate in the pipeline: the Manager's own client and requirement, through the API as the app does.
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${API_URL}${path}`, { data, headers: WRITE_HEADERS });
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as { id: string };
  };
  const me = (await (await page.request.get(`${API_URL}/auth/me`)).json()) as { id: string };
  const client = await post("/clients", { name: `Deepa Textiles ${run}`, managerId: me.id });
  const requirement = await post("/requirements", { clientId: client.id, title: `Telecaller ${run}`, openings: 1 });
  const candidate = await post("/candidates", { name: candidateName, phone: randomPhone() });
  await post("/submissions", { candidateId: candidate.id, requirementId: requirement.id });

  await page.goto("/interviews");
  await page.getByRole("button", { name: "Schedule interview" }).click();
  const sheet = page.getByRole("dialog", { name: "Schedule interview" });
  await sheet.getByRole("searchbox").fill(candidateName);
  await sheet.getByRole("button", { name: new RegExp(candidateName) }).click();
  await sheet.getByRole("button", { name: "Schedule interview" }).click();
  await expect(page.getByText("Interview scheduled.")).toBeVisible();
  await expect(sheet).toBeHidden();

  await page.goto("/dashboard");
  const today = page.getByRole("region", { name: "Interviews today" });
  await expect(today).toContainText(candidateName);
  await expect(today).toContainText("Round 1");
});
