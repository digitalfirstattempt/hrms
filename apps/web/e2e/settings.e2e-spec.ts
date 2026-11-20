import { randomBytes } from "node:crypto";
import { EMPLOYER_CONTRIBUTION_READ_ROLES, MUTABLE_NOTIFICATION_KINDS, NOTIFICATION_KIND_LABEL, ROLE_LABEL, ROLES, canManageAppSettings } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { API_URL, WRITE_HEADERS } from "./env";
import { login, signInAs, signInAsNewPerson, userFor } from "./users";

// Settings for every role (T-786 to T-791, T-805, T-866, T-867): everyone gets their profile, password, second factor,
// devices and notification choices; only
// the Owner gets the agency's sections and the jump list that leads to them. Sections other tasks add (TDS, offer-letter
// wording) are not named here: the jump list is checked against the page's own anchors, so they pass without a change.

const PERSONAL = ["Your profile", "Change password", "Two-step verification", "Devices and sign-ins", "Notifications"];
const OWNER_ONLY = ["Company details", "Leave policy", "Shifts", "Payroll earnings", "Payroll deductions", "Deduction exceptions", "Employer contributions", "Configuration", "Managed elsewhere"];

for (const role of ROLES) {
  test(`Settings for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors = consoleErrors(page);
    await signInAs(page, role);
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();

    const jumpList = page.getByRole("navigation", { name: "On this page" });
    const links = jumpList.getByRole("link");
    await expect(links.first()).toBeVisible();
    const labels = await links.allTextContents();
    expect(labels.slice(0, PERSONAL.length)).toEqual(PERSONAL);
    for (const label of PERSONAL) await expect(page.getByRole("heading", { name: label, level: 2, exact: true })).toBeVisible();
    const profile = page.getByRole("region", { name: "Your profile" });
    await expect(profile.getByText(userFor(role).email)).toBeVisible();

    if (canManageAppSettings(role)) {
      for (const label of OWNER_ONLY) {
        expect(labels, `jump list has ${label}`).toContain(label);
        await expect(page.getByRole("heading", { name: label, level: 2, exact: true })).toBeVisible();
      }
      // Every link lands on a section that exists, so a section added later cannot ship with a dead link.
      const hrefs = await links.evaluateAll((anchors) => anchors.map((a) => a.getAttribute("href") ?? "#missing"));
      for (const href of hrefs) await expect(page.locator(href), `anchor ${href}`).toHaveCount(1);
    } else {
      // Accounts reads the employer costs without changing them (T-900, D-357); everyone else gets none of the Owner's.
      const readsCosts = (EMPLOYER_CONTRIBUTION_READ_ROLES as readonly string[]).includes(role);
      if (readsCosts) {
        expect(labels).toContain("Employer contributions");
        await expect(page.getByRole("heading", { name: "Employer contributions", level: 2, exact: true })).toBeVisible();
      }
      for (const label of OWNER_ONLY.filter((l) => !(readsCosts && l === "Employer contributions"))) {
        expect(labels, `jump list hides ${label}`).not.toContain(label);
        await expect(page.getByRole("heading", { name: label, level: 2, exact: true })).toHaveCount(0);
      }
      await expect(profile.getByText(ROLE_LABEL[role], { exact: true })).toBeVisible();
      // The API is the boundary: a non-Owner is refused the settings list whatever the page shows. Read through the
      // page's request context, not the browser, so it adds nothing to the console.
      const refused = await page.request.get(`${API_URL}/settings/app`);
      expect(refused.status()).toBe(403);
    }
    expect(errors).toEqual([]);
  });
}

test("a person changes their password; a wrong current one is refused and other devices sign out", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  const person = await signInAsNewPerson(page, "MANAGER");

  // A second device signed in with the same login.
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await login(otherPage, person);
  expect((await otherPage.request.get(`${API_URL}/auth/me`)).ok(), "second device is signed in").toBe(true);

  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Change password" });
  const newPassword = randomBytes(12).toString("base64url");

  // Wrong current password: refused with the API's sentence, and the other device stays in.
  await section.getByLabel("Current password").fill(`${person.password}-wrong`);
  await section.getByLabel(/^New password/).fill(newPassword);
  await section.getByLabel("Repeat new password").fill(newPassword);
  await section.getByRole("button", { name: "Change password" }).click();
  await expect(section.getByRole("alert")).toHaveText("Your current password is incorrect.");
  expect((await otherPage.request.get(`${API_URL}/auth/me`)).ok(), "a refused change keeps the other device in").toBe(true);

  // Two new passwords that differ are caught before anything is sent.
  await section.getByLabel("Current password").fill(person.password);
  await section.getByLabel("Repeat new password").fill(`${newPassword}x`);
  await section.getByRole("button", { name: "Change password" }).click();
  await expect(section.getByText("The two new passwords do not match.")).toBeVisible();

  // The right current password changes it: this device stays in, the other is signed out.
  await section.getByLabel("Repeat new password").fill(newPassword);
  await section.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed. Other devices are signed out.")).toBeVisible();
  await expect(section.getByLabel("Current password")).toHaveValue("");
  expect((await page.request.get(`${API_URL}/auth/me`)).ok(), "this device stays signed in").toBe(true);
  expect((await otherPage.request.get(`${API_URL}/auth/me`)).status(), "the other device is signed out").toBe(401);
  await other.close();

  // Only the new password signs in now.
  const old = await page.request.post(`${API_URL}/auth/login`, { data: { email: person.email, password: person.password }, headers: WRITE_HEADERS });
  expect(old.status()).toBe(401);
  await login(page, { email: person.email, password: newPassword });

  // The wrong-password 400 is the one error the browser logs: a handled 4xx the test expects.
  expect(errors.filter(handled(400))).toEqual([]);
});

test("a person turns a notification kind off and on; the choice is kept on reload", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAsNewPerson(page, "MANAGER");
  const label = NOTIFICATION_KIND_LABEL[MUTABLE_NOTIFICATION_KINDS[0]];

  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Notifications" });
  const box = () => section.getByRole("checkbox", { name: label, exact: true });
  await expect(box()).toBeChecked();

  const saved = page.waitForResponse((r) => r.url().endsWith("/notifications/preferences") && r.request().method() === "PUT");
  await box().click(); // the box follows the saved list, so `uncheck()` (which checks the state at once) would race the save
  expect((await saved).ok(), "mute saved").toBe(true);
  await page.reload();
  await expect(box()).not.toBeChecked();

  const restored = page.waitForResponse((r) => r.url().endsWith("/notifications/preferences") && r.request().method() === "PUT");
  await box().click();
  expect((await restored).ok(), "unmute saved").toBe(true);
  await page.reload();
  await expect(box()).toBeChecked();

  // A kind that asks someone to act or tells them a decision stays on and cannot be unticked.
  const required = await section.locator("input[type=checkbox]:disabled").all();
  expect(required.length, "some kinds are required").toBeGreaterThan(0);
  for (const checkbox of required) await expect(checkbox).toBeChecked();
  expect(errors).toEqual([]);
});

test("the Owner saves a number setting; it is kept on reload and a value out of range is refused", async ({ page }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  // `presence.idleMinutes` (1 to 120) is read only by the attendance presence board, which no other spec asserts on, so
  // it is safe to change while specs run in parallel. The test puts the old value back.
  const key = "presence.idleMinutes";
  const label = "Idle after (minutes)";
  const list = await page.request.get(`${API_URL}/settings/app`);
  const before = ((await list.json()) as { key: string; value: number }[]).find((s) => s.key === key)?.value;
  expect(typeof before, `${key} is in the registry`).toBe("number");
  const next = before === 25 ? 26 : 25;

  try {
    await page.goto("/settings");
    const row = page.locator("form").filter({ has: page.getByLabel(label) });
    await expect(row.getByLabel(label)).toHaveValue(String(before));
    await expect(row.getByRole("button", { name: "Save" })).toBeDisabled();

    await row.getByLabel(label).fill(String(next));
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(`${label} saved.`)).toBeVisible();
    await expect(row.getByText(/^Set by /)).toBeVisible();

    await page.reload();
    await expect(page.getByLabel(label)).toHaveValue(String(next));

    // The row's Changes list shows the value before the save (T-2212, D-22154c), newest first.
    const saved = page.locator("form").filter({ has: page.getByLabel(label) });
    await saved.getByText("Changes", { exact: true }).click();
    await expect(saved.getByRole("listitem").first()).toContainText(`From ${before} to ${next}`);

    // The API holds the range, not the page (the input's own min and max only hint).
    const tooBig = await page.request.put(`${API_URL}/settings/app/${key}`, { data: { value: 121 }, headers: WRITE_HEADERS });
    expect(tooBig.status()).toBe(400);
  } finally {
    const restored = await page.request.put(`${API_URL}/settings/app/${key}`, { data: { value: before }, headers: WRITE_HEADERS });
    expect(restored.ok(), "put the setting back").toBe(true);
  }
  expect(errors).toEqual([]);
});
