import { ROLES, ROLE_LABEL, canUseAssistant } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { API_URL } from "./env";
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
