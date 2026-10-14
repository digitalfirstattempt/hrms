import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

test("a 400 with two messages shows each next to its field and marks it invalid (T-019)", async ({ page }) => {
  await signInAs(page, "MANAGER");
  await page.goto("/clients");

  await page.getByRole("button", { name: "Add client" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add client" });
  // Spaces pass the browser's `required`; the API trims them to nothing. 14 characters is not a GSTIN.
  await sheet.getByLabel("Client name").fill("   ");
  await sheet.getByLabel("GSTIN").fill("27AAPFU0939F1Z");
  await sheet.getByRole("button", { name: "Add client" }).click();

  const name = sheet.getByLabel("Client name");
  const gstin = sheet.getByLabel("GSTIN");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(gstin).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription(/\S/);
  await expect(gstin).toHaveAccessibleDescription(/\S/);
  const nameMessage = (await name.getAttribute("aria-describedby")) ?? "";
  const gstinMessage = (await gstin.getAttribute("aria-describedby")) ?? "";
  expect(nameMessage).toBe("name-error");
  expect(gstinMessage).toBe("gstin-error");
  expect(await sheet.locator(`[id="${nameMessage}"]`).textContent()).not.toEqual(await sheet.locator(`[id="${gstinMessage}"]`).textContent());
  // Every sentence sits next to a field, so the form-level note stays away.
  await expect(sheet.getByRole("alert")).toHaveCount(0);
});

test("a form with the shared Field shows the API sentence next to the field and keeps its hint (T-049)", async ({ page }) => {
  await signInAs(page, "BOSS");
  await page.goto("/employees");

  await page.getByRole("button", { name: "Add employee" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add employee" });
  // Spaces pass the browser's `required`; the API trims them to nothing.
  await sheet.getByLabel("Full name").fill("   ");
  await sheet.getByLabel("Work email").fill(`deepa.${Date.now().toString(36)}@firstattempt.test`);
  await sheet.getByLabel("First password").fill("a-long-enough-password");
  await sheet.getByRole("button", { name: "Add employee" }).click();

  await expect(sheet.getByLabel("Full name")).toHaveAttribute("aria-invalid", "true");
  await expect(sheet.locator("#name-error")).toBeVisible();
  await expect(sheet.getByText("At least 8 characters. They sign in with it.")).toBeVisible();
});

test("a 403 on a module query shows the No access state, not the API sentence (T-019)", async ({ page }) => {
  await signInAs(page, "MANAGER");
  await page.route(/\/api\/v1\/clients(\?|$)/, (route) =>
    route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ statusCode: 403, message: "Forbidden resource", error: "Forbidden" }) }),
  );
  await page.goto("/clients");

  await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();
  await expect(page.getByText("Forbidden resource")).toHaveCount(0);
});
