// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE, REENGAGE_DEFAULT_IDLE_DAYS, STAGE_LABEL } from "@fa/shared";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ReengageView } from "./reengage-view";

const queries = vi.hoisted(() => ({ useReengagement: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const nav = vi.hoisted(() => ({ replace: vi.fn(), params: new URLSearchParams() }));
const config = vi.hoisted(() => ({ useStageName: vi.fn() }));
vi.mock("../../_components/queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/pipeline-config", () => config);
vi.mock("./contact-dialog", () => ({
  ContactDialog: ({ row, onOpenChange }: { row: { name: string } | null; onOpenChange: (open: boolean) => void }) =>
    row ? (
      <div role="dialog" aria-label="contact dialog">
        {`dialog for ${row.name}`}
        <button type="button" onClick={() => onOpenChange(false)}>
          Done
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          Stay open
        </button>
      </div>
    ) : null,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/candidates/re-engage",
  useSearchParams: () => nav.params,
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  code: 7,
  name: "Deepa",
  phone: "9876543210",
  currentCompany: "Deepa Textiles",
  currentLocation: "Pune",
  experienceMonths: 30,
  noticePeriodDays: 15,
  owner: { id: "o1", name: "Deepa Owner" },
  canContact: true,
  contactCount: 1,
  lastSubmission: { requirementTitle: "Backend engineer", clientName: "Deepa Clients", stage: "DROPPED", updatedAt: "2026-10-01T10:00:00.000Z", rejectionReason: "Salary too high" },
  lastContact: { channel: "CALL", outcome: "NO_RESPONSE", contactedBy: { id: "u1", name: "Deepa Recruiter" }, createdAt: "2026-10-05T10:00:00.000Z" },
  ...over,
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE, ...over });

function setup(role: string, state: { data?: unknown; error?: unknown; isPending?: boolean } = {}, search = "") {
  nav.params = new URLSearchParams(search);
  session.useCurrentUser.mockReturnValue({ id: "me", role });
  queries.useReengagement.mockReturnValue({ data: state.data, error: state.error ?? null, isPending: state.isPending ?? false, isFetching: false });
  render(<ReengageView />);
  return userEvent.setup();
}

const lastQuery = () => queries.useReengagement.mock.calls.at(-1)?.[0];
const baseQuery = {
  q: undefined,
  location: undefined,
  contact: "ready",
  idleDays: REENGAGE_DEFAULT_IDLE_DAYS,
  maxNoticePeriodDays: undefined,
  minExperienceMonths: undefined,
  maxExperienceMonths: undefined,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

beforeEach(() => {
  installDomPolyfills();
  nav.replace.mockReset();
  queries.useReengagement.mockReset();
  config.useStageName.mockReturnValue((s: keyof typeof STAGE_LABEL) => STAGE_LABEL[s]);
});
afterEach(cleanup);

describe("Re-engage access", () => {
  it("tells a role without Candidates it has no access and asks the API for nothing", () => {
    setup("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(queries.useReengagement).not.toHaveBeenCalled();
  });
});

describe("Re-engage filters in the URL", () => {
  it("starts with the defaults: ready to contact, idle 30 days", () => {
    setup("RECRUITER", { data: page([row()]) });
    expect(lastQuery()).toEqual(baseQuery);
    expect(screen.getByLabelText("Filter by contact").textContent).toContain("Ready to contact");
    expect(screen.getByLabelText("Filter by time since last activity").textContent).toContain("Idle 30+ days");
  });

  it("reads every filter from the URL and sends it", () => {
    setup("MANAGER", { data: page([row()]) }, "q=deepa&location=Pune&contact=never&idle=90&notice=30&exp=12-35&page=2");
    expect(lastQuery()).toEqual({
      q: "deepa",
      location: "Pune",
      contact: "never",
      idleDays: 90,
      maxNoticePeriodDays: 30,
      minExperienceMonths: 12,
      maxExperienceMonths: 35,
      page: 2,
      pageSize: DEFAULT_PAGE_SIZE,
    });
  });

  it("sends an open-ended experience band with no maximum, and a minimum of 0 for the first band", () => {
    setup("MANAGER", { data: page([row()]) }, "exp=60-");
    expect(lastQuery()).toMatchObject({ minExperienceMonths: 60, maxExperienceMonths: undefined });
    cleanup();
    setup("MANAGER", { data: page([row()]) }, "exp=0-11");
    expect(lastQuery()).toMatchObject({ minExperienceMonths: undefined, maxExperienceMonths: 11 });
  });

  it("falls back to the defaults for values the page does not offer", () => {
    setup("MANAGER", { data: page([row()]) }, "contact=bogus&idle=7&notice=5&exp=nope");
    expect(lastQuery()).toEqual(baseQuery);
  });

  it("treats a notice of 0 as 'can join at once', not as no filter", () => {
    setup("MANAGER", { data: page([row()]) }, "notice=0");
    expect(lastQuery().maxNoticePeriodDays).toBe(0);
    expect(screen.getByLabelText("Filter by notice period").textContent).toContain("Can join at once");
  });

  it("changes the contact filter and resets the page; the default drops the key", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "page=3");
    await user.click(screen.getByLabelText("Filter by contact"));
    await user.click(screen.getByRole("option", { name: "Contacted recently" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage?contact=recent", { scroll: false });
  });

  it("goes back to Ready to contact by dropping the key", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "contact=never");
    await user.click(screen.getByLabelText("Filter by contact"));
    await user.click(screen.getByRole("option", { name: "Ready to contact" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage", { scroll: false });
  });

  it("changes the idle window, and the default of 30 drops the key", async () => {
    const user = setup("MANAGER", { data: page([row()]) });
    await user.click(screen.getByLabelText("Filter by time since last activity"));
    await user.click(screen.getByRole("option", { name: "Idle 180+ days" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage?idle=180", { scroll: false });
  });

  it("offers 'Any time since activity' and 30 days again", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "idle=0");
    expect(screen.getByLabelText("Filter by time since last activity").textContent).toContain("Any time since activity");
    await user.click(screen.getByLabelText("Filter by time since last activity"));
    await user.click(screen.getByRole("option", { name: "Idle 30+ days" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage", { scroll: false });
  });

  it("changes the experience band and clears it again", async () => {
    const user = setup("MANAGER", { data: page([row()]) });
    await user.click(screen.getByLabelText("Filter by experience"));
    await user.click(screen.getByRole("option", { name: "3 to 5 years" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage?exp=36-59", { scroll: false });
    cleanup();
    nav.replace.mockReset();
    const again = setup("MANAGER", { data: page([row()]) }, "exp=36-59");
    await again.click(screen.getByLabelText("Filter by experience"));
    await again.click(screen.getByRole("option", { name: "Any experience" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage", { scroll: false });
  });

  it("changes the notice period and clears it again", async () => {
    const user = setup("MANAGER", { data: page([row()]) });
    await user.click(screen.getByLabelText("Filter by notice period"));
    await user.click(screen.getByRole("option", { name: "Within 60 days" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage?notice=60", { scroll: false });
    cleanup();
    nav.replace.mockReset();
    const again = setup("MANAGER", { data: page([row()]) }, "notice=60");
    await again.click(screen.getByLabelText("Filter by notice period"));
    await again.click(screen.getByRole("option", { name: "Any notice period" }));
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage", { scroll: false });
  });

  it("searches name and location together, trimmed, and resets the page", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "page=2");
    await user.type(screen.getByLabelText("Search candidates"), "  Deepa ");
    await user.type(screen.getByLabelText("Filter by location"), " Pune ");
    await user.keyboard("{Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage?q=Deepa&location=Pune", { scroll: false });
  });

  it("clears the search when both boxes are emptied", async () => {
    const user = setup("MANAGER", { data: page([row()]) }, "q=deepa&location=Pune");
    await user.clear(screen.getByLabelText("Search candidates"));
    await user.clear(screen.getByLabelText("Filter by location"));
    await user.keyboard("{Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage", { scroll: false });
  });
});

describe("Re-engage list states", () => {
  it("shows a skeleton while loading", () => {
    setup("MANAGER", { isPending: true });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Nobody to re-engage")).toBeNull();
  });

  it("shows the API's sentence on failure and No access on a 403", () => {
    setup("MANAGER", { error: new ApiError(500, ["Could not load."]) });
    expect(screen.getByText("Could not load.")).toBeTruthy();
    cleanup();
    setup("MANAGER", { error: new ApiError(403, ["Forbidden"]) });
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("says nobody is left when nothing is filtered", () => {
    setup("MANAGER", { data: page([]) });
    expect(screen.getByText("Nobody to re-engage")).toBeTruthy();
  });

  it.each(["q=deepa", "location=Pune", "notice=15", "exp=12-35", "contact=never", "idle=90"])("says no candidates match when %s filters the list", (search) => {
    setup("MANAGER", { data: page([]) }, search);
    expect(screen.getByText("No candidates match")).toBeTruthy();
    expect(screen.getByText("Try another search, or widen the filters.")).toBeTruthy();
  });

  it("sends a page past the end back to the last page", () => {
    setup("MANAGER", { data: page([], { page: 5, total: DEFAULT_PAGE_SIZE + 1 }) }, "page=5");
    expect(nav.replace).toHaveBeenCalledWith("/candidates/re-engage?page=2", { scroll: false });
  });

  it("pages forward and back, dropping the page key on page 1", async () => {
    const user = setup("MANAGER", { data: page([row()], { page: 2, total: DEFAULT_PAGE_SIZE * 3 }) }, "page=2");
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(nav.replace).toHaveBeenLastCalledWith("/candidates/re-engage?page=3", { scroll: false });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(nav.replace).toHaveBeenLastCalledWith("/candidates/re-engage", { scroll: false });
  });
});

describe("Re-engage rows", () => {
  it("prints the candidate's details, last role and last contact", () => {
    setup("RECRUITER", { data: page([row()]) });
    const table = screen.getByRole("table");
    expect(within(table).getByText("CAND-0007")).toBeTruthy();
    expect(within(table).getByText(/9876543210/)).toBeTruthy();
    expect(within(table).getByText(/Deepa Textiles/)).toBeTruthy();
    expect(within(table).getByText("Pune · 2.5 yrs · Notice 15 d · Owner Deepa Owner")).toBeTruthy();
    expect(within(table).getAllByText("Backend engineer").length).toBeGreaterThan(0);
    expect(within(table).getAllByText(/Deepa Clients · Dropped .* · Salary too high/).length).toBeGreaterThan(0);
    expect(within(table).getAllByText("Call · No response").length).toBeGreaterThan(0);
    expect(within(table).getAllByText(/Deepa Recruiter · /).length).toBeGreaterThan(0);
  });

  it("leaves out empty details and says never submitted and never contacted", () => {
    setup("RECRUITER", {
      data: page([row({ currentCompany: null, currentLocation: null, experienceMonths: null, noticePeriodDays: null, lastSubmission: null, lastContact: null })]),
    });
    expect(screen.getAllByText("Never submitted").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Never contacted").length).toBeGreaterThan(0);
    expect(screen.getByText("Owner Deepa Owner")).toBeTruthy();
    expect(screen.queryByText(/Notice/)).toBeNull();
  });

  it("omits the rejection reason, and shows the contact count only past one", () => {
    setup("RECRUITER", {
      data: page([row({ contactCount: 3, lastSubmission: { requirementTitle: "Analyst", clientName: "Deepa Clients", stage: "SCREENING", updatedAt: "2026-10-01T10:00:00.000Z", rejectionReason: null } })]),
    });
    expect(screen.getAllByText(/Deepa Clients · Screening [^·]*$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/· 3 contacts/).length).toBeGreaterThan(0);
  });

  it("does not show a contact count for a single contact", () => {
    setup("RECRUITER", { data: page([row({ contactCount: 1 })]) });
    expect(screen.queryByText(/contacts$/)).toBeNull();
  });
});

describe("Logging a contact", () => {
  it("opens the dialog from 'Log contact' for a candidate who can be contacted", async () => {
    const user = setup("RECRUITER", { data: page([row()]) });
    await user.click(screen.getByRole("button", { name: "Log contact for Deepa" }));
    expect(screen.getByText("dialog for Deepa")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers only 'View log' during the cool-down", async () => {
    const user = setup("RECRUITER", { data: page([row({ canContact: false })]) });
    expect(screen.queryByRole("button", { name: /Log contact for/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "View contact log of Deepa" }));
    expect(screen.getByText("dialog for Deepa")).toBeTruthy();
  });

  it("keeps the dialog open when it asks to stay open", async () => {
    const user = setup("RECRUITER", { data: page([row()]) });
    await user.click(screen.getByRole("button", { name: "Log contact for Deepa" }));
    await user.click(screen.getByRole("button", { name: "Stay open" }));
    expect(screen.getByText("dialog for Deepa")).toBeTruthy();
  });
});
