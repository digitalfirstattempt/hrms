// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { navForRole, type Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AppSidebar, MORE_OPEN_KEY } from "./app-sidebar";

const mocks = vi.hoisted(() => ({ pathname: "/dashboard", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/session", () => ({
  useCurrentUser: () => ({ name: "Deepa", email: "deepa@example.com", role: "BOSS" }),
  useLogout: () => ({ isPending: false, mutate: () => undefined }),
}));
vi.mock("@/lib/agency-shell", () => ({ useAgencyShell: () => ({ agencyName: "First Attempt", logoUrl: null }) }));
vi.mock("@/lib/chat-unread", () => ({ useChatUnread: () => ({ data: { total: 0 } }) }));

function show(role: Role, pathname: string, search = "", { open = true }: { open?: boolean } = {}) {
  mocks.pathname = pathname;
  mocks.search = search;
  const nav = navForRole(role);
  return render(
    <TooltipProvider>
      <SidebarProvider defaultOpen={open}>
        <AppSidebar sections={nav.sections} footer={nav.footer} />
      </SidebarProvider>
    </TooltipProvider>,
  );
}

/** The link with this exact text; sub-menu links and entry links are both anchors. */
const link = (name: string) => screen.getByRole("link", { name });
const isActive = (name: string) => link(name).getAttribute("data-active") === "true";

beforeEach(() => {
  installDomPolyfills();
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  localStorage.clear();
});
afterEach(cleanup);

describe("AppSidebar children", () => {
  it("shows a module's children under it while the page is inside the module", () => {
    show("BOSS", "/invoices/drafts");
    const toggle = screen.getByRole("button", { name: "Invoices pages" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(isActive("Drafts")).toBe(true);
    expect(isActive("Billing due")).toBe(false);
    expect(link("Drafts").getAttribute("href")).toBe("/invoices/drafts");
  });

  it("keeps a module closed while the page is elsewhere, and opens it on the chevron", async () => {
    show("BOSS", "/dashboard");
    const toggle = screen.getByRole("button", { name: "Invoices pages" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Drafts" })).toBeNull();
    await userEvent.setup().click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(link("Drafts")).toBeTruthy();
  });

  it("links the module to its first page", () => {
    show("BOSS", "/dashboard");
    expect(link("Invoices").getAttribute("href")).toBe("/invoices");
    expect(link("Lineups").getAttribute("href")).toBe("/interviews");
  });

  it("marks only Interviews on /interviews and only the line-up sheet on ?when=LINEUP", () => {
    show("RECRUITER", "/interviews");
    expect(isActive("Interviews")).toBe(true);
    expect(isActive("Line-up sheet")).toBe(false);
    cleanup();
    show("RECRUITER", "/interviews", "when=LINEUP");
    expect(isActive("Line-up sheet")).toBe(true);
    expect(isActive("Interviews")).toBe(false);
    expect(link("Line-up sheet").getAttribute("href")).toBe("/interviews?when=LINEUP");
  });

  it("does not mark the module itself while a child is marked", () => {
    show("BOSS", "/invoices/drafts");
    // The module link and its first child are both named "Invoices"; neither is marked.
    expect(screen.getAllByRole("link", { name: "Invoices" }).map((a) => a.getAttribute("data-active"))).toEqual(["false", "false"]);
    cleanup();
    show("BOSS", "/invoices");
    expect(screen.getAllByRole("link", { name: "Invoices" }).map((a) => a.getAttribute("data-active"))).toEqual(["false", "true"]);
  });

  it("marks the most specific entry: Applications, not Candidates", () => {
    show("RECRUITER", "/candidates/applications");
    expect(isActive("Applications")).toBe(true);
    expect(isActive("Candidates")).toBe(false);
  });

  it("gives a Recruiter Client leads as its own entry, with no Clients module", () => {
    show("RECRUITER", "/clients/prospects");
    expect(isActive("Client leads")).toBe(true);
    expect(screen.queryByRole("button", { name: "Clients pages" })).toBeNull();
  });
});

describe("AppSidebar More section", () => {
  const more = () => screen.getByRole("button", { name: "More" });

  it("is closed by default", () => {
    show("BOSS", "/dashboard");
    expect(more().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Announcements" })).toBeNull();
  });

  it("is open while the page is inside it, with the page marked", () => {
    show("BOSS", "/sla");
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(isActive("SLA tracker")).toBe(true);
  });

  it("remembers the user's choice", async () => {
    show("BOSS", "/dashboard");
    await userEvent.setup().click(more());
    expect(localStorage.getItem(MORE_OPEN_KEY)).toBe("true");
    cleanup();
    show("BOSS", "/dashboard");
    expect(more().getAttribute("aria-expanded")).toBe("true");
    await userEvent.setup().click(more());
    expect(localStorage.getItem(MORE_OPEN_KEY)).toBe("false");
    cleanup();
    show("BOSS", "/dashboard");
    expect(more().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens on a page inside it even when the user closed it", () => {
    localStorage.setItem(MORE_OPEN_KEY, "false");
    show("BOSS", "/reports");
    expect(more().getAttribute("aria-expanded")).toBe("true");
  });

  it("shows its entries in icon mode, where the label is hidden", () => {
    show("BOSS", "/dashboard", "", { open: false });
    expect(link("Announcements")).toBeTruthy();
  });
});

describe("AppSidebar sections", () => {
  it("lists the steps of the work for a Recruiter", () => {
    const { container } = show("RECRUITER", "/dashboard");
    const labels = [...container.querySelectorAll('[data-sidebar="group-label"]')].map((l) => l.textContent);
    expect(labels).toEqual(["Overview", "Business", "Hiring", "People", "More"]);
    const hiring = container.querySelectorAll('[data-sidebar="group"]')[2] as HTMLElement;
    expect(within(hiring).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Follow-ups", "Candidates", "Applications", "Partner applications", "Lineups", "Selected", "Mapped vendors",
    ]);
  });

  it("styles every section label, the collapsible More one too, as small uppercase with letter spacing (PT-1)", () => {
    const { container } = show("RECRUITER", "/dashboard");
    const labels = [...container.querySelectorAll('[data-sidebar="group-label"]')];
    expect(labels.length).toBeGreaterThan(1);
    for (const label of labels) {
      expect(label.className).toContain("uppercase");
      expect(label.className).toContain("tracking-wider");
      expect(label.className).toContain("text-overline");
    }
  });
});
