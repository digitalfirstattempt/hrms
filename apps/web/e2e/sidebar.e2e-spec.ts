import { ALL_NAV_ITEMS, canAccess, navForRole, ROLE_LABEL, ROLES, type NavItem } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

// "My payslips" shows only while the Owner has turned `payslip.selfService` on (T-508); it is off by default.
const shown = (items: NavItem[]) => items.filter((i) => i.slug !== "my-payslips");

// Each role sees exactly its `navForRole` entries, in order, with More closed until opened, children under their
// module (T-2370, D-22370), and gets "No access" on a module it can't open.
for (const role of ROLES) {
  test(`sidebar for ${ROLE_LABEL[role]}`, async ({ page }) => {
    await signInAs(page, role);
    await page.goto("/dashboard");

    const nav = navForRole(role);
    const sidebar = page.locator('[data-sidebar="sidebar"]');
    const content = sidebar.locator('[data-sidebar="content"]');
    await expect(sidebar.getByText(ROLE_LABEL[role], { exact: true })).toBeVisible();
    await expect(sidebar.locator('[data-sidebar="footer"] a')).toHaveText(nav.footer.map((i) => i.title));

    // On the dashboard every module is closed and so is More: only the open sections' entries are links.
    const open = nav.sections.filter((s) => !s.collapsible).flatMap((s) => shown(s.items).map((i) => i.title));
    await expect(content.locator("a")).toHaveText(open);

    // Opening More adds its entries after the open sections.
    const more = nav.sections.find((s) => s.collapsible);
    if (more) {
      await content.getByRole("button", { name: "More" }).click();
      await expect(content.locator("a")).toHaveText(nav.sections.flatMap((s) => shown(s.items).map((i) => i.title)));
    }

    // A module's children show under it once the page is inside it.
    const parent = nav.sections.flatMap((s) => s.items).find((i) => i.children);
    if (parent?.children) {
      await page.goto(`/${parent.children[1]!.slug}`);
      await expect(content.locator('[data-sidebar="menu-sub"] a')).toHaveText(parent.children.map((c) => c.title));
    }

    const blocked = ALL_NAV_ITEMS.find((item) => !item.slug.includes("?") && !canAccess(role, item));
    if (blocked) {
      await page.goto(`/${blocked.slug}`);
      await expect(page.getByText("No access")).toBeVisible();
    }
  });
}
