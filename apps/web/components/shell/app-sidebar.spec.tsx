// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { navForRole, type Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AppSidebar, MORE_OPEN_KEY, sectionOpenKey } from "./app-sidebar";

const mocks = vi.hoisted(() => ({ pathname: "/dashboard", search: "", role: "BOSS", badges: {} as Record<string, number> }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/session", () => ({
  useCurrentUser: () => ({ name: "Deepa", email: "deepa@example.com", role: mocks.role }),
  useLogout: () => ({ isPending: false, mutate: () => undefined }),
}));
vi.mock("@/lib/agency-shell", () => ({ useAgencyShell: () => ({ agencyName: "First Attempt", logoUrl: null }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
// The counts come from the API; the pure helpers (labels, sum) stay real.
vi.mock("@/lib/nav-badges", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/nav-badges")>()),
  useNavBadges: () => mocks.badges,
}));

function tree(role: Role, open: boolean) {
  const nav = navForRole(role);
  return (
    <TooltipProvider>
      <SidebarProvider defaultOpen={open}>
        <AppSidebar sections={nav.sections} footer={nav.footer} />
      </SidebarProvider>
    </TooltipProvider>
  );
}

function show(role: Role, pathname: string, search = "", { open = true }: { open?: boolean } = {}) {
  mocks.pathname = pathname;
  mocks.search = search;
  mocks.role = role;
  const view = render(tree(role, open));
  /** The same sidebar after a navigation. */
  const goTo = (next: string) => {
    mocks.pathname = next;
    view.rerender(tree(role, open));
  };
  return { ...view, goTo };
}

/** The link with this exact text; sub-menu links and entry links are both anchors. */
const link = (name: string) => screen.getByRole("link", { name });
const isActive = (name: string) => link(name).getAttribute("data-active") === "true";
/** A section's label, which is its toggle. The name starts with the title; a closed section may add its count. */
const section = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title}`) });
const isOpen = (title: string) => section(title).getAttribute("aria-expanded") === "true";
const sectionBadge = (title: string) => section(title).querySelector('[data-slot="section-badge"]');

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
  mocks.badges = {};
});
afterEach(cleanup);

describe("AppSidebar children", () => {
  it("shows a module's children under it while the page is inside the module", () => {
    show("BOSS", "/invoices/collections");
    const toggle = screen.getByRole("button", { name: "Invoices pages" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(isActive("Collections")).toBe(true);
    expect(isActive("Notes & deposits")).toBe(false);
    expect(link("Collections").getAttribute("href")).toBe("/invoices/collections");
  });

  it("lists the 5 Invoices sub-areas, not their tab pages (R-13)", () => {
    show("BOSS", "/invoices");
    const sub = screen.getByRole("button", { name: "Invoices pages" }).closest("li")!;
    expect(within(sub).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Invoices", "Invoices", "Collections", "Notes & deposits", "Staffing", "Accounting export",
    ]);
    expect(screen.queryByRole("link", { name: "Drafts" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Receivables aging" })).toBeNull();
  });

  it("marks the sub-area on one of its tab pages", () => {
    show("BOSS", "/invoices/receivables-aging");
    expect(isActive("Collections")).toBe(true);
    cleanup();
    show("ACCOUNTS", "/invoices/staffing/bulk");
    expect(isActive("Staffing")).toBe(true);
    cleanup();
    show("BOSS", "/invoices/deposits");
    expect(isActive("Notes & deposits")).toBe(true);
  });

  it("keeps a module closed while the page is elsewhere, and opens it on the chevron", async () => {
    // Finance is open by default for Accounts.
    show("ACCOUNTS", "/dashboard");
    const toggle = screen.getByRole("button", { name: "Invoices pages" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Collections" })).toBeNull();
    await userEvent.setup().click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(link("Collections")).toBeTruthy();
  });

  it("links the module to its first page", () => {
    show("ACCOUNTS", "/dashboard");
    expect(link("Invoices").getAttribute("href")).toBe("/invoices");
    expect(link("Payroll").getAttribute("href")).toBe("/payroll");
    cleanup();
    show("RECRUITER", "/dashboard");
    expect(link("Lineups").getAttribute("href")).toBe("/interviews");
  });

  it("marks only Interviews on /interviews and only the line-up sheet on ?when=LINEUP", () => {
    show("RECRUITER", "/interviews");
    expect(isActive("Interviews")).toBe(true);
    expect(isActive("Day sheet")).toBe(false);
    cleanup();
    show("RECRUITER", "/interviews", "when=LINEUP");
    expect(isActive("Day sheet")).toBe(true);
    expect(isActive("Interviews")).toBe(false);
    expect(link("Day sheet").getAttribute("href")).toBe("/interviews?when=LINEUP");
  });

  it("links the Lineups page under the Lineups module and marks it on /lineups (T-2471)", () => {
    show("RECRUITER", "/lineups");
    const links = screen.getAllByRole("link", { name: "Lineups" });
    expect(links.map((l) => l.getAttribute("href"))).toEqual(expect.arrayContaining(["/interviews", "/lineups"]));
    expect(isActive("Day sheet")).toBe(false);
    expect(isActive("Interviews")).toBe(false);
  });

  it("does not mark the module itself while a child is marked", () => {
    show("BOSS", "/invoices/collections");
    // The module link and its first child are both named "Invoices"; neither is marked.
    expect(screen.getAllByRole("link", { name: "Invoices" }).map((a) => a.getAttribute("data-active"))).toEqual(["false", "false"]);
    cleanup();
    show("BOSS", "/invoices");
    expect(screen.getAllByRole("link", { name: "Invoices" }).map((a) => a.getAttribute("data-active"))).toEqual(["false", "true"]);
    cleanup();
    // Drafts is a tab of the Invoices sub-area.
    show("BOSS", "/invoices/drafts");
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

  it("shows Selected and Joinings under Lineups (R-12)", () => {
    show("TL", "/candidates/selected");
    expect(screen.getByRole("button", { name: "Lineups pages" }).getAttribute("aria-expanded")).toBe("true");
    expect(isActive("Selected")).toBe(true);
    expect(isActive("Candidates")).toBe(false);
    expect(link("Joinings").getAttribute("href")).toBe("/joinings");
    cleanup();
    show("TL", "/joinings");
    expect(isActive("Joinings")).toBe(true);
    expect(isActive("Selected")).toBe(false);
  });

  it("gives Accounts neither Joinings nor the Lineups module (T-2487)", () => {
    show("ACCOUNTS", "/invoices/billing-due");
    expect(screen.queryByRole("link", { name: "Joinings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lineups pages" })).toBeNull();
  });

  it("puts the cost sheet under Payroll, and under its own entry for a Manager", () => {
    show("BOSS", "/cost-sheet/funding");
    expect(screen.getByRole("button", { name: "Payroll pages" }).getAttribute("aria-expanded")).toBe("true");
    expect(isActive("Funding")).toBe(true);
    expect(link("Cost sheet").getAttribute("href")).toBe("/cost-sheet");
    cleanup();
    show("MANAGER", "/cost-sheet/funding");
    expect(screen.queryByRole("button", { name: "Payroll pages" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cost sheet pages" }).getAttribute("aria-expanded")).toBe("true");
    expect(isActive("Funding")).toBe(true);
  });

  it("puts Timesheets under Attendance and My performance and Incentives under Performance", () => {
    show("MANAGER", "/timesheets");
    expect(isActive("Timesheets")).toBe(true);
    expect(screen.getByRole("button", { name: "Attendance pages" }).getAttribute("aria-expanded")).toBe("true");
    cleanup();
    show("RECRUITER", "/incentives");
    expect(isActive("My incentives")).toBe(true);
    expect(link("My performance").getAttribute("href")).toBe("/my-performance");
    // A Recruiter reads no timesheets: Attendance is a plain entry.
    expect(screen.queryByRole("button", { name: "Attendance pages" })).toBeNull();
  });
});

describe("AppSidebar sections (R-11)", () => {
  const openSections = (titles: string[]) => titles.filter(isOpen);

  it("gives Overview no toggle", () => {
    show("BOSS", "/reports");
    expect(screen.queryByRole("button", { name: /^Overview/ })).toBeNull();
    expect(link("Dashboard")).toBeTruthy();
  });

  it("opens Business and Hiring by default for the Owner and a Manager", () => {
    show("BOSS", "/dashboard");
    expect(openSections(["Business", "Hiring", "People", "Finance", "More", "Platform"])).toEqual(["Business", "Hiring"]);
    expect(screen.queryByRole("link", { name: "Employees" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Announcements" })).toBeNull();
    cleanup();
    show("MANAGER", "/dashboard");
    expect(openSections(["Business", "Hiring", "People", "Finance", "More"])).toEqual(["Business", "Hiring"]);
  });

  it("opens People too for a TL and a Recruiter", () => {
    show("TL", "/dashboard");
    expect(openSections(["Business", "Hiring", "People", "More"])).toEqual(["Business", "Hiring", "People"]);
    cleanup();
    show("RECRUITER", "/dashboard");
    expect(openSections(["Business", "Hiring", "People", "More"])).toEqual(["Business", "Hiring", "People"]);
  });

  it("opens Finance, not People, for Accounts", () => {
    show("ACCOUNTS", "/dashboard");
    expect(openSections(["Business", "Hiring", "People", "Finance", "More"])).toEqual(["Business", "Hiring", "Finance"]);
  });

  it("shows only the entries of the open sections on first load", () => {
    const { container } = show("BOSS", "/dashboard");
    const content = container.querySelector('[data-sidebar="content"]') as HTMLElement;
    expect(within(content).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Dashboard", "Clients", "Requirements", "Candidates", "Applications", "Partner applications", "Lineups", "Sourcing", "Vendors",
    ]);
  });

  it("is open while the page is inside it, with the page marked, and cannot be closed then", async () => {
    show("BOSS", "/sla");
    expect(isOpen("More")).toBe(true);
    expect(isActive("SLA tracker")).toBe(true);
    await userEvent.setup().click(section("More"));
    expect(isOpen("More")).toBe(true);
    expect(localStorage.getItem(sectionOpenKey("More"))).toBeNull();
  });

  it("opens the section of a child page and of a tab page", () => {
    show("BOSS", "/invoices/receivables-aging");
    expect(isOpen("Finance")).toBe(true);
    cleanup();
    show("BOSS", "/timesheets");
    expect(isOpen("People")).toBe(true);
  });

  it("goes back to closed when the page leaves a section the user did not open", () => {
    const { goTo } = show("BOSS", "/payroll");
    expect(isOpen("Finance")).toBe(true);
    goTo("/dashboard");
    expect(isOpen("Finance")).toBe(false);
    goTo("/expenses");
    expect(isOpen("Finance")).toBe(true);
  });

  it("remembers the user's choice per section", async () => {
    const user = userEvent.setup();
    show("BOSS", "/dashboard");
    await user.click(section("People"));
    expect(isOpen("People")).toBe(true);
    expect(localStorage.getItem(sectionOpenKey("People"))).toBe("true");
    await user.click(section("Hiring"));
    expect(isOpen("Hiring")).toBe(false);
    expect(localStorage.getItem(sectionOpenKey("Hiring"))).toBe("false");
    expect(localStorage.getItem(sectionOpenKey("Business"))).toBeNull();
    cleanup();
    show("BOSS", "/dashboard");
    expect(isOpen("People")).toBe(true);
    expect(isOpen("Hiring")).toBe(false);
    expect(isOpen("Business")).toBe(true);
    await userEvent.setup().click(section("People"));
    expect(localStorage.getItem(sectionOpenKey("People"))).toBe("false");
    cleanup();
    show("BOSS", "/dashboard");
    expect(isOpen("People")).toBe(false);
  });

  it("lets the stored choice win over the role's default, both ways", () => {
    localStorage.setItem(sectionOpenKey("Business"), "false");
    localStorage.setItem(sectionOpenKey("Finance"), "true");
    show("BOSS", "/dashboard");
    expect(isOpen("Business")).toBe(false);
    expect(isOpen("Finance")).toBe(true);
    expect(isOpen("Hiring")).toBe(true);
  });

  it("opens on a page inside it even when the user closed it", () => {
    localStorage.setItem(sectionOpenKey("More"), "false");
    show("BOSS", "/reports");
    expect(isOpen("More")).toBe(true);
  });

  it("still reads the More choice kept under the old key, until the new key is set", () => {
    localStorage.setItem(MORE_OPEN_KEY, "true");
    show("BOSS", "/dashboard");
    expect(isOpen("More")).toBe(true);
    // The old key is only for More.
    expect(isOpen("People")).toBe(false);
    cleanup();
    localStorage.setItem(sectionOpenKey("More"), "false");
    show("BOSS", "/dashboard");
    expect(isOpen("More")).toBe(false);
  });

  it("falls back to the role's default when the browser refuses storage", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    try {
      show("BOSS", "/dashboard");
      expect(isOpen("Hiring")).toBe(true);
      expect(isOpen("More")).toBe(false);
    } finally {
      getItem.mockRestore();
    }
  });

  it("shows every section's entries in icon mode, where the labels are hidden", () => {
    show("BOSS", "/dashboard", "", { open: false });
    expect(link("Announcements")).toBeTruthy();
    expect(link("Employees")).toBeTruthy();
    expect(link("Payments")).toBeTruthy();
  });

  it("lists the steps of the work for a Recruiter", () => {
    const { container } = show("RECRUITER", "/dashboard");
    const labels = [...container.querySelectorAll('[data-sidebar="group-label"]')].map((l) => l.textContent);
    expect(labels).toEqual(["Overview", "Business", "Hiring", "People", "More"]);
    const hiring = container.querySelectorAll('[data-sidebar="group"]')[2] as HTMLElement;
    expect(within(hiring).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Follow-ups", "Candidates", "Applications", "Partner applications", "Lineups", "Mapped vendors",
    ]);
  });

  it("styles every section label, the ones that open and close too, as small uppercase with letter spacing (PT-1)", () => {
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

describe("AppSidebar badges", () => {
  it("shows no badge at all while nothing is waiting", () => {
    const { container } = show("BOSS", "/dashboard");
    expect(container.querySelector('[data-slot="section-badge"]')).toBeNull();
    expect(container.querySelector('[data-sidebar="menu-badge"]')).toBeNull();
  });

  it("shows the unread chat count on the closed More label (T-2370c)", () => {
    mocks.badges = { chat: 3 };
    show("BOSS", "/dashboard");
    expect(isOpen("More")).toBe(false);
    expect(sectionBadge("More")?.textContent).toBe("3");
    expect(sectionBadge("More")?.getAttribute("aria-label")).toBe("3 new in More");
    expect(sectionBadge("Hiring")).toBeNull();
  });

  it("moves the count from the label to the Chat entry when More is opened", async () => {
    mocks.badges = { chat: 3 };
    show("BOSS", "/dashboard");
    await userEvent.setup().click(section("More"));
    expect(sectionBadge("More")).toBeNull();
    expect(screen.getByLabelText("3 unread chat messages").textContent).toBe("3");
  });

  it("shows the waiting counts on Applications and Partner applications while Hiring is open", () => {
    mocks.badges = { "candidates/applications": 4, "candidates/partner-applications": 12 };
    show("RECRUITER", "/dashboard");
    expect(screen.getByLabelText("4 applications waiting").textContent).toBe("4");
    expect(screen.getByLabelText("12 partner applications not called yet").textContent).toBe("12");
    expect(sectionBadge("Hiring")).toBeNull();
  });

  it("shows the sum of a closed section's counts on its label", async () => {
    mocks.badges = { chat: 2, "candidates/applications": 4, "candidates/partner-applications": 12 };
    show("TL", "/dashboard");
    await userEvent.setup().click(section("Hiring"));
    expect(isOpen("Hiring")).toBe(false);
    expect(sectionBadge("Hiring")?.textContent).toBe("16");
    expect(sectionBadge("More")?.textContent).toBe("2");
    expect(screen.queryByLabelText("4 applications waiting")).toBeNull();
  });

  it("prints 99+ above 99, on an entry and on a label", () => {
    mocks.badges = { chat: 150, "candidates/applications": 100 };
    show("BOSS", "/dashboard");
    expect(sectionBadge("More")?.textContent).toBe("99+");
    expect(screen.getByLabelText("100 applications waiting").textContent).toBe("99+");
  });

  it("draws entry counts in the danger red, never the indigo primary (PT-1)", () => {
    mocks.badges = { chat: 3, "candidates/applications": 4, "candidates/partner-applications": 12 };
    show("BOSS", "/chat");
    for (const label of ["4 applications waiting", "12 partner applications not called yet", "3 unread chat messages"]) {
      const classes = screen.getByLabelText(label).className.split(/\s+/);
      expect(classes).toContain("bg-danger");
      expect(classes).toContain("text-background");
      expect(classes).not.toContain("bg-primary");
      expect(classes).not.toContain("text-primary-foreground");
      // The text stays on the red while the entry is hovered or is the current page.
      expect(classes).toContain("peer-hover/menu-button:text-background");
      expect(classes).toContain("peer-data-active/menu-button:text-background");
      expect(classes.some((name) => name.endsWith("text-sidebar-accent-foreground"))).toBe(false);
    }
  });

  it("draws the closed section's count in the same danger red", async () => {
    mocks.badges = { chat: 2, "candidates/applications": 4 };
    show("TL", "/dashboard");
    await userEvent.setup().click(section("Hiring"));
    for (const title of ["Hiring", "More"]) {
      const classes = sectionBadge(title)?.className.split(/\s+/) ?? [];
      expect(classes).toContain("bg-danger");
      expect(classes).toContain("text-background");
      expect(classes).not.toContain("bg-primary");
    }
  });

  it("shows the count on the entry of the section the page is inside", () => {
    mocks.badges = { chat: 1 };
    show("BOSS", "/chat");
    expect(sectionBadge("More")).toBeNull();
    expect(screen.getByLabelText("1 unread chat messages")).toBeTruthy();
  });
});
