// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Briefcase, FileText, LayoutGrid, Users } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DETAIL_TAB_KEY, DetailTabs, detailTabLabel, detailTabValue } from "./detail-tabs";

const nav = vi.hoisted(() => ({ query: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/vendors/v-1",
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.query),
}));

beforeEach(() => {
  installDomPolyfills();
  nav.query = "";
  nav.replace.mockReset();
});
afterEach(cleanup);

const TABS = [
  { value: "overview", label: "Overview", icon: LayoutGrid, content: <p>Overview body</p> },
  { value: "jobs", label: "Jobs", icon: Briefcase, count: 0, content: <p>Jobs body</p> },
  { value: "candidates", label: "Candidates", icon: Users, count: 3, content: <p>Candidates body</p> },
  { value: "documents", label: "Documents", icon: FileText, content: <p>Documents body</p> },
];

describe("detailTabValue", () => {
  it("keeps a known tab value", () => {
    expect(detailTabValue("candidates", TABS)).toBe("candidates");
  });

  it("falls back to the first tab for a missing, empty or unknown value", () => {
    expect(detailTabValue(null, TABS)).toBe("overview");
    expect(detailTabValue(undefined, TABS)).toBe("overview");
    expect(detailTabValue("", TABS)).toBe("overview");
    expect(detailTabValue("payroll", TABS)).toBe("overview");
  });

  it("is empty with no tabs", () => {
    expect(detailTabValue("jobs", [])).toBe("");
  });
});

describe("detailTabLabel", () => {
  it("adds the count in brackets, a 0 included", () => {
    expect(detailTabLabel("Candidates", 3)).toBe("Candidates (3)");
    expect(detailTabLabel("Jobs", 0)).toBe("Jobs (0)");
  });

  it("is the plain label without a count", () => {
    expect(detailTabLabel("Overview")).toBe("Overview");
  });
});

describe("DetailTabs", () => {
  it("opens Overview first with no tab in the URL and shows counts", () => {
    render(<DetailTabs label="Vendor sections" tabs={TABS} />);
    expect(screen.getByRole("tablist", { name: "Vendor sections" })).toBeTruthy();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Overview", "Jobs (0)", "Candidates (3)", "Documents"]);
    expect(screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Overview body")).toBeTruthy();
    expect(screen.queryByText("Jobs body")).toBeNull();
  });

  it("opens the tab named in ?tab=", () => {
    nav.query = "tab=candidates";
    render(<DetailTabs label="Vendor sections" tabs={TABS} />);
    expect(screen.getByRole("tab", { name: "Candidates (3)" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Candidates body")).toBeTruthy();
    expect(screen.queryByText("Overview body")).toBeNull();
  });

  it("opens Overview for an unknown ?tab=", () => {
    nav.query = "tab=nope";
    render(<DetailTabs label="Vendor sections" tabs={TABS} />);
    expect(screen.getByText("Overview body")).toBeTruthy();
  });

  it("writes the chosen tab to the URL and keeps the other keys", async () => {
    nav.query = "from=list";
    const user = userEvent.setup();
    render(<DetailTabs label="Vendor sections" tabs={TABS} />);
    await user.click(screen.getByRole("tab", { name: "Jobs (0)" }));
    expect(nav.replace).toHaveBeenCalledWith(`/vendors/v-1?from=list&${DETAIL_TAB_KEY}=jobs`, { scroll: false });
  });

  it("removes ?tab= when going back to Overview", async () => {
    nav.query = "tab=documents";
    const user = userEvent.setup();
    render(<DetailTabs label="Vendor sections" tabs={TABS} />);
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    expect(nav.replace).toHaveBeenCalledWith("/vendors/v-1", { scroll: false });
  });

  it("scrolls the tab row sideways", () => {
    render(<DetailTabs label="Vendor sections" tabs={TABS} />);
    expect(screen.getByRole("tablist").parentElement?.className).toContain("overflow-x-auto");
  });

  it("renders nothing without tabs", () => {
    const { container } = render(<DetailTabs label="Vendor sections" tabs={[]} />);
    expect(container.innerHTML).toBe("");
  });
});
