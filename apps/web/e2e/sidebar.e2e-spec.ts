import { ALL_NAV_ITEMS, canAccess, navForRole, ROLE_LABEL, ROLES } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

// Each role sees exactly its `navForRole` links, in order, and gets "No access" on a module it can't open.
for (const role of ROLES) {
  test(`sidebar for ${ROLE_LABEL[role]}`, async ({ page }) => {
    await signInAs(page, role);
    await page.goto("/dashboard");

    const nav = navForRole(role);
    const sidebar = page.locator('[data-sidebar="sidebar"]');
    await expect(sidebar.getByText(ROLE_LABEL[role], { exact: true })).toBeVisible();
    await expect(sidebar.locator('[data-sidebar="content"] a')).toHaveText(nav.sections.flatMap((s) => s.items.map((i) => i.title)));
    await expect(sidebar.locator('[data-sidebar="footer"] a')).toHaveText(nav.footer.map((i) => i.title));

    const blocked = ALL_NAV_ITEMS.find((item) => !canAccess(role, item));
    if (blocked) {
      await page.goto(`/${blocked.slug}`);
      await expect(page.getByText("No access")).toBeVisible();
    }
  });
}
