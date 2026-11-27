import { ALL_NAV_ITEMS, canAccess, navForRole, ROLE_LABEL, ROLES, sectionOpenByDefault, type NavItem } from "@fa/shared";
import { expect, test } from "@playwright/test";
import { signInAs } from "./users";

// "My payslips" shows only while the Owner has turned `payslip.selfService` on (T-508); it is off by default.
const shown = (items: NavItem[]) => items.filter((i) => i.slug !== "my-payslips");

// Each role sees exactly its `navForRole` entries, in order, with the sections outside its default closed until opened
// (T-2393, D-22393), children under their module (T-2370, D-22370), and gets "No access" on a module it can't open.
for (const role of ROLES) {
  test(`sidebar for ${ROLE_LABEL[role]}`, async ({ page }) => {
    await signInAs(page, role);
    await page.goto("/dashboard");

    const nav = navForRole(role);
    const sidebar = page.locator('[data-sidebar="sidebar"]');
    const content = sidebar.locator('[data-sidebar="content"]');
    await expect(sidebar.getByText(ROLE_LABEL[role], { exact: true })).toBeVisible();
    await expect(sidebar.locator('[data-sidebar="footer"] a')).toHaveText(nav.footer.map((i) => i.title));

    // On the dashboard every module is closed, and so is every section the role does not see open by default
    // (R-11, T-2393): only the open sections' entries are links.
    const titles = (sections: typeof nav.sections) => sections.flatMap((s) => shown(s.items).map((i) => i.title));
    const isOpen = (title: string) => sectionOpenByDefault(role, title);
    await expect(content.locator("a")).toHaveText(titles(nav.sections.filter((s) => isOpen(s.title))));

    // Each closed section opens on its label, adding its entries in sidebar order.
    for (const section of nav.sections.filter((s) => !isOpen(s.title))) {
      await content.getByRole("button", { name: section.title }).click();
    }
    await expect(content.locator("a")).toHaveText(titles(nav.sections));

    // A section the user closes stays closed after a reload.
    const business = nav.sections.find((s) => s.title === "Business");
    if (business) {
      await content.getByRole("button", { name: "Business" }).click();
      await expect(content.locator("a")).toHaveText(titles(nav.sections.filter((s) => s.title !== "Business")));
      await page.reload();
      await expect(content.getByRole("button", { name: "Business" })).toHaveAttribute("aria-expanded", "false");
      await content.getByRole("button", { name: "Business" }).click();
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
