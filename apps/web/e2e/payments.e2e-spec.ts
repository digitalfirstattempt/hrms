import { ROLE_LABEL } from "@fa/shared";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAs } from "./users";

// The pending-amount strip above the Payments tabs (T-778, D-103): its two parts are the totals the
// Outstanding and Vendor payments tabs show, and the total is their sum. The sums themselves are
// checked against the data in the API e2e suite (`apps/api/test/payments.e2e-spec.ts`).

/** The big number of a stat card, found by its label (a regular expression source). */
const valueOf = (scope: Locator | Page, label: string) => scope.locator("p", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::p[1]");

/** "₹1,23,456.78" → paise. */
const toPaise = (text: string) => Math.round(Number(text.replace(/[^\d.]/g, "")) * 100);

for (const role of ["BOSS", "ACCOUNTS", "MANAGER"] as const) {
  test(`pending amount strip for ${ROLE_LABEL[role]}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await signInAs(page, role);
    await page.goto("/payments");

    const strip = page.getByRole("region", { name: "Pending amount" });
    const clients = valueOf(strip, "Clients owe us");
    const vendors = valueOf(strip, "We owe vendors");
    const total = valueOf(strip, "Total pending");
    await expect(total).toHaveText(/₹/);
    const [c, v, t] = [toPaise(await clients.innerText()), toPaise(await vendors.innerText()), toPaise(await total.innerText())];
    expect(t).toBe(c + v);

    // Each part opens its own tab, whose unfiltered total is the same number.
    await strip.getByRole("link", { name: /Clients owe us/ }).click();
    await expect(page).toHaveURL(/tab=outstanding/);
    await expect(valueOf(page, "Outstanding")).toHaveText(await clients.innerText());
    await strip.getByRole("link", { name: /We owe vendors/ }).click();
    await expect(page).toHaveURL(/tab=vendors/);
    await expect(valueOf(page, String.raw`Due \(\d+\)`)).toHaveText(await vendors.innerText());
    expect(errors).toEqual([]);
  });
}

test("a TL has no access to Payments and no strip", async ({ page }) => {
  await signInAs(page, "TL");
  await page.goto("/payments");
  await expect(page.getByText("No access", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Pending amount" })).toHaveCount(0);
});
