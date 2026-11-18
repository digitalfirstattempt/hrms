import { ROLES, ROLE_LABEL, canUseAssistant } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { API_URL } from "./env";
import { consoleErrors } from "./console";
import { signInAs } from "./users";

// Each role opens the AI assistant or is told it has no access, and the page shows the state the
// server is in: "not set up" without an ANTHROPIC_API_KEY, the chat with one. The spec never asks a
// question, because that would call the real provider. What an answer holds, for every role and
// every lookup, is checked in the API e2e suite (`apps/api/test/assistant*.e2e-spec.ts`).
for (const role of ROLES) {
  test(`AI assistant for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await signInAs(page, role);
    await page.goto("/ai");

    if (!canUseAssistant(role)) {
      await expect(page.getByText("No access", { exact: true })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Your question" })).toHaveCount(0);
      // The page never asked the API for anything it would refuse.
      expect(errors).toEqual([]);
      return;
    }

    await expect(page.getByRole("heading", { name: "AI assistant", level: 1 })).toBeVisible();
    const status = await page.request.get(`${API_URL}/assistant/status`);
    expect(status.ok()).toBe(true);
    const { enabled } = (await status.json()) as { enabled: boolean };

    if (enabled) {
      await expect(page.getByRole("heading", { name: "Ask about your data" })).toBeVisible();
      await expect(page.getByRole("button", { name: "How many joinings this month?" })).toBeVisible();
      const box = page.getByRole("textbox", { name: "Your question" });
      await expect(box).toBeVisible();
      // Nothing to send yet.
      await expect(page.getByRole("button", { name: "Ask", exact: true })).toBeDisabled();
      await box.fill("How many joinings this month?");
      await expect(page.getByRole("button", { name: "Ask", exact: true })).toBeEnabled();
    } else {
      await expect(page.getByText("The AI assistant is not set up yet")).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Your question" })).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
}

test("the AI assistant is in the sidebar for the roles that can open it and not for the others", async ({ page }) => {
  await signInAs(page, "MANAGER");
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "AI assistant" })).toBeVisible();

  await signInAs(page, "RECRUITER");
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "AI assistant" })).toHaveCount(0);
});

// "Write with AI" on the requirement form (T-801): the action follows the server's key and the agency's AI switch;
// without them the same button fills a template (D-1910), and the form works either way. The spec never asks for a
// draft, because that would call the real provider; the draft, the limits and the roles are checked in
// `apps/api/test/assistant-job-description.e2e-spec.ts`.
test("the requirement form offers Write with AI, or a template when AI is off", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await signInAs(page, "MANAGER");
  const status = await page.request.get(`${API_URL}/assistant/job-description/status`);
  expect(status.ok()).toBe(true);
  const { enabled } = (await status.json()) as { enabled: boolean };

  await page.goto("/requirements");
  const sheet = page.getByRole("dialog");
  // The click is retried: before the page hydrates it opens nothing.
  await expect(async () => {
    await page.getByRole("button", { name: "Add requirement" }).first().click();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass();
  if (enabled) {
    const writeWithAi = sheet.getByRole("button", { name: "Write with AI" });
    await expect(writeWithAi).toBeEnabled();
    await writeWithAi.click();
    await expect(sheet.getByLabel("Skills")).toBeVisible();
    await expect(sheet.getByLabel("Experience")).toBeVisible();
    await expect(sheet.getByLabel("Client notes")).toBeVisible();
  } else {
    await expect(sheet.getByRole("button", { name: "Write with AI" })).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: "Fill from template" })).toBeEnabled();
    await expect(sheet.getByText(/AI is off for your agency/)).toBeVisible();
  }
  // The description is still a plain field the person can write in.
  const description = sheet.getByLabel("Job description");
  await description.fill("Telecaller for the Pune office.");
  await expect(description).toHaveValue("Telecaller for the Pune office.");
  expect(errors).toEqual([]);
});

// "Focus today" on the dashboard and "Team report" on Reports (T-810): both follow the role, and without the key or the
// agency's AI switch they are worked out by fixed rules (D-1910), so the pages work either way. The spec never asks
// for a report, because with AI on that would call the real provider; what they hold, the scope and the limits are
// checked in `apps/api/test/assistant-suggestions.e2e-spec.ts`.
for (const role of ROLES) {
  test(`Focus today and Team report for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors = consoleErrors(page);
    const assistantCalls: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/assistant/")) assistantCalls.push(request.url());
    });
    await signInAs(page, role);

    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/, level: 1 })).toBeVisible();
    const focus = page.getByRole("heading", { name: "First Attempt AI" });
    await page.goto("/reports");
    const teamReport = page.getByRole("button", { name: "Team report" });

    if (!canUseAssistant(role)) {
      await expect(focus).toHaveCount(0);
      // Accounts opens Reports (finance), but the Team report is not theirs.
      await expect(teamReport).toHaveCount(0);
      // Nothing was asked of the assistant routes, which would answer 403.
      expect(assistantCalls).toEqual([]);
      expect(errors).toEqual([]);
      return;
    }

    const status = await page.request.get(`${API_URL}/assistant/status`);
    expect(status.ok()).toBe(true);
    const { enabled } = (await status.json()) as { enabled: boolean };

    await page.goto("/dashboard");
    await expect(focus).toBeVisible();
    // With AI off the suggestions come from the rules and say so (or there is nothing to suggest).
    if (!enabled) await expect(page.getByText(/AI is off for your agency/).or(page.getByText("Nothing needs your attention today."))).toBeVisible();

    await page.goto("/reports");
    await expect(teamReport).toBeVisible();
    const dialog = page.getByRole("dialog", { name: "Team report" });
    // The click is retried: before the page hydrates it opens nothing.
    await expect(async () => {
      await teamReport.click();
      await expect(dialog).toBeVisible({ timeout: 1_000 });
    }).toPass();
    // AI on or off, the report can be written: by the model, or by the rules (D-1910).
    await expect(dialog.getByRole("button", { name: "Write report" })).toBeEnabled();
    expect(errors).toEqual([]);
  });
}
