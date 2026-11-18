import { expect, test } from "@playwright/test";
import { consoleErrors, handled } from "./console";
import { signInAs } from "./users";

// T-2106 (T-2090, D-2200): the Owner makes the public vendor page link; it is shown once, a reload never shows it
// again, and making a new one turns the old link off at once.
test("the public page link is shown once and a new one replaces the old", async ({ page, browser }) => {
  const errors = consoleErrors(page);
  await signInAs(page, "BOSS");
  await page.goto("/vendors/registration-links");
  const card = page.getByRole("region", { name: "Public registration page" });

  // Make a link: straight away when there is none, after the confirm when one exists.
  const make = async () => {
    const button = card.getByRole("button", { name: /^Make (the|a new) link$/ });
    const replacing = (await button.textContent())?.includes("new") ?? false;
    await button.click();
    if (replacing) await page.getByRole("button", { name: "Make a new link" }).last().click();
    const input = card.getByLabel("Public registration page link");
    await expect(input).toBeVisible();
    await expect(card.getByText("Copy it now: it is shown only once.")).toBeVisible();
    return input.inputValue();
  };

  const first = await make();
  expect(first).toMatch(/\/vendor-join\/[A-Za-z0-9_-]{43}$/);

  // The page opens for a visitor with no session.
  const visitor = await browser.newContext();
  const open = await visitor.newPage();
  await open.goto(new URL(first).pathname);
  await expect(open.getByRole("form", { name: "Vendor registration" })).toBeVisible();

  // A reload never shows the link again; the API keeps only its hash.
  await page.reload();
  await expect(card.getByText("The link was shown once, when it was made.")).toBeVisible();
  await expect(card.getByLabel("Public registration page link")).toHaveCount(0);

  // A new link works and the old one stops at once.
  const second = await make();
  expect(second).not.toBe(first);
  await open.goto(new URL(first).pathname);
  await expect(open.getByText("Registration is closed")).toBeVisible();
  await open.goto(new URL(second).pathname);
  await expect(open.getByRole("form", { name: "Vendor registration" })).toBeVisible();
  await visitor.close();

  expect(errors.filter(handled(404))).toEqual([]);
});
