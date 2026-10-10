import { expect, test } from "@playwright/test";
import { WEB_URL } from "./env";
import { signInAs, userFor } from "./users";

test("a signed-out visit goes to /login with ?next and returns there after sign-in", async ({ page }) => {
  const owner = userFor("BOSS");
  await page.goto("/clients");
  await expect(page).toHaveURL(/\/login\?next=%2Fclients$/);

  await page.getByLabel("Work email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/clients$/);
  await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
});

test("a ?next pointing off the site opens the dashboard instead", async ({ page }) => {
  const owner = userFor("BOSS");
  await page.goto(`/login?next=${encodeURIComponent("//example.com/dashboard")}`);
  await page.getByLabel("Work email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  expect(new URL(page.url()).origin).toBe(new URL(WEB_URL).origin);
});

test("sign out returns to /login and the app asks to sign in again", async ({ page }) => {
  await signInAs(page, "BOSS");
  await page.goto("/dashboard");
  await page.getByRole("button", { name: userFor("BOSS").name }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
});
