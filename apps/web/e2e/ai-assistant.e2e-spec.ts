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

// "Write with AI" on the requirement form (T-801): the action follows the server's key, and the form
// works either way. The spec never asks for a draft, because that would call the real provider; the
// draft, the limits and the roles are checked in `apps/api/test/assistant-job-description.e2e-spec.ts`.
test("the requirement form offers Write with AI, and says so when the server has no key", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await signInAs(page, "MANAGER");
  const status = await page.request.get(`${API_URL}/assistant/job-description/status`);
  expect(status.ok()).toBe(true);
  const { enabled } = (await status.json()) as { enabled: boolean };

  await page.goto("/requirements");
  await page.getByRole("button", { name: "Add requirement" }).first().click();
  const sheet = page.getByRole("dialog");
  const writeWithAi = sheet.getByRole("button", { name: "Write with AI" });
  await expect(writeWithAi).toBeVisible();
  if (enabled) {
    await expect(writeWithAi).toBeEnabled();
    await writeWithAi.click();
    await expect(sheet.getByLabel("Skills")).toBeVisible();
    await expect(sheet.getByLabel("Experience")).toBeVisible();
    await expect(sheet.getByLabel("Client notes")).toBeVisible();
  } else {
    await expect(writeWithAi).toBeDisabled();
    await expect(sheet.getByText(/AI is not set up yet/)).toBeVisible();
  }
  // The description is still a plain field the person can write in.
  const description = sheet.getByLabel("Job description");
  await description.fill("Telecaller for the Pune office.");
  await expect(description).toHaveValue("Telecaller for the Pune office.");
  expect(errors).toEqual([]);
});

// "Focus today" on the dashboard and "Team report" on Reports (T-810): both follow the role and the server's key, and
// the pages work either way. The spec never asks for suggestions or a report, because that would call the real
// provider; what they hold, the scope and the limits are checked in `apps/api/test/assistant-suggestions.e2e-spec.ts`.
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
    if (!enabled) await expect(page.getByText(/AI suggestions are not set up yet/)).toBeVisible();

    await page.goto("/reports");
    await expect(teamReport).toBeVisible();
    await teamReport.click();
    const dialog = page.getByRole("dialog", { name: "Team report" });
    await expect(dialog).toBeVisible();
    if (enabled) {
      await expect(dialog.getByRole("button", { name: "Write report" })).toBeEnabled();
    } else {
      await expect(dialog.getByText(/AI is not set up yet/)).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Write report" })).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });
}
