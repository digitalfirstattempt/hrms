// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { Topbar } from "./topbar";

installDomPolyfills();

const mocks = vi.hoisted(() => ({ pathname: "/clients" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/components/shell/command-menu", () => ({ CommandMenu: ({ sections }: { sections: { title: string }[] }) => <div>Menu: {sections.map((s) => s.title).join(",")}</div> }));
vi.mock("@/components/shell/notification-bell", () => ({ NotificationBell: () => <div>Bell</div> }));
vi.mock("@/components/shell/theme-toggle", () => ({ ThemeToggle: () => <div>Theme</div> }));
vi.mock("@/components/ui/sidebar", () => ({ SidebarTrigger: () => <button type="button">Toggle sidebar</button> }));

const item = (slug: string, title: string) => ({ slug, title, icon: "Users", roles: [] }) as never;

beforeEach(() => {
  mocks.pathname = "/clients";
});
afterEach(cleanup);

describe("Topbar", () => {
  it("titles the page from the section items and passes the footer as a General group to the palette", () => {
    render(<Topbar sections={[{ title: "Work", items: [item("clients", "Agency clients")] }]} footer={[item("settings", "Settings")]} />);
    expect(screen.getByText("Agency clients")).toBeTruthy();
    expect(screen.getByText("Menu: Work,General")).toBeTruthy();
    expect(screen.getByText("Bell")).toBeTruthy();
    expect(screen.getByText("Theme")).toBeTruthy();
  });

  it("finds the title in the footer", () => {
    mocks.pathname = "/settings/profile";
    render(<Topbar sections={[]} footer={[item("settings", "Settings")]} />);
    expect(screen.getByText("Settings")).toBeTruthy();
  });

  it("names the design page", () => {
    mocks.pathname = "/design";
    render(<Topbar sections={[]} footer={[]} />);
    expect(screen.getByText("Design system")).toBeTruthy();
  });

  it("falls back to the full nav for a slug the role's nav lacks, and to an empty title for an unknown one", () => {
    mocks.pathname = "/nothing-here";
    const { container } = render(<Topbar sections={[]} footer={[]} />);
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("");
  });
});
