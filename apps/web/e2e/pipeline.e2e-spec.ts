import { STAGE_LABEL, STAGES } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { API_URL, WRITE_HEADERS } from "./env";
import { signInAs } from "./users";

/** Phone in its stored form, random so runs never collide on the unique phone. */
const randomPhone = () => `9${String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, "0")}`;

test("a Manager adds a candidate to the pipeline, moves them by the card menu and sees the stage history", async ({ page }) => {
  const run = Date.now().toString(36);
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
  await post("/requirements", { clientId: client.id, title: requirementTitle, openings: 1 });
  await post("/candidates", { name: candidateName, phone: randomPhone() });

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
