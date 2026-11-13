// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AppSidebar } from "./app-sidebar";

installDomPolyfills();

const mocks = vi.hoisted(() => ({
  pathname: "/clients",
  logout: vi.fn(),
  logoutPending: false,
  unread: undefined as { total: number } | undefined,
  shell: { agencyName: null as string | null, logoUrl: null as string | null },
}));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => createElement("img", { src, alt }) }));
vi.mock("@/lib/session", () => ({
  useCurrentUser: () => ({ name: "Deepa", email: "deepa@example.com", role: "BOSS" }),
  useLogout: () => ({ mutate: mocks.logout, isPending: mocks.logoutPending }),
}));
vi.mock("@/lib/chat-unread", () => ({ useChatUnread: () => ({ data: mocks.unread }) }));
vi.mock("@/lib/agency-shell", () => ({ useAgencyShell: () => mocks.shell }));

const item = (slug: string, title: string) => ({ slug, title, icon: "Users", roles: [] }) as never;
const sections = [
  { title: "Work", items: [item("clients", "Clients"), item("chat", "Chat")] },
  { title: "Money", items: [item("invoices", "Invoices")] },
];

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  mocks.pathname = "/clients";
  mocks.logout.mockReset();
  mocks.logoutPending = false;
  mocks.unread = undefined;
  mocks.shell = { agencyName: null, logoUrl: null };
});
afterEach(cleanup);

function setup() {
  render(
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar sections={sections} footer={[item("settings", "Settings")]} />
      </SidebarProvider>
    </TooltipProvider>,
  );
}

describe("AppSidebar", () => {
  it("lists every section and its links, and the footer link", () => {
    setup();
    expect(screen.getByText("Work")).toBeTruthy();
    expect(screen.getByText("Money")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Invoices" }).getAttribute("href")).toBe("/invoices");
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
    expect(screen.getByRole("link", { name: "First Attempt HRMS home" }).getAttribute("href")).toBe("/dashboard");
  });

  it("marks the open page and its sub pages as active, and others not", () => {
    mocks.pathname = "/invoices/drafts";
    setup();
    expect(screen.getByRole("link", { name: "Invoices" }).getAttribute("data-active")).toBe("true");
    expect(screen.getByRole("link", { name: "Clients" }).getAttribute("data-active")).toBe("false");
  });

  it("does not treat a longer slug as the same page", () => {
    mocks.pathname = "/clients-archive";
    setup();
    expect(screen.getByRole("link", { name: "Clients" }).getAttribute("data-active")).toBe("false");
  });

  it("shows the agency's name from the shell branding", () => {
    mocks.shell = { agencyName: "Deepa Staffing", logoUrl: null };
    setup();
    expect(screen.getByText("Deepa Staffing")).toBeTruthy();
  });

  it("shows the unread chat count beside Chat only", () => {
    mocks.unread = { total: 4 };
    setup();
    expect(screen.getByLabelText("4 unread chat messages").textContent).toBe("4");
  });

  it("caps the chat badge at 99+", () => {
    mocks.unread = { total: 150 };
    setup();
    expect(screen.getByLabelText("150 unread chat messages").textContent).toBe("99+");
  });

  it("shows no chat badge when nothing is unread", () => {
    mocks.unread = { total: 0 };
    setup();
    expect(screen.queryByLabelText(/unread chat messages/)).toBeNull();
  });

  it("shows the person in the account menu with a settings link and signs out", async () => {
    setup();
    const user = userEvent.setup();
    expect(screen.getByText("Owner")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Deepa/ }));
    expect(await screen.findByText("deepa@example.com")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Profile & settings/ })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: /Sign out/ }));
    expect(mocks.logout).toHaveBeenCalled();
  });

  it("disables Sign out while it runs", async () => {
    mocks.logoutPending = true;
    setup();
    await userEvent.setup().click(screen.getByRole("button", { name: /Deepa/ }));
    expect((await screen.findByRole("menuitem", { name: /Sign out/ })).getAttribute("aria-disabled")).toBe("true");
  });
});
