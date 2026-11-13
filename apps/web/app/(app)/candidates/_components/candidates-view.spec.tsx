// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidatesView } from "./candidates-view";
import type { Candidate } from "./queries";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
const queries = vi.hoisted(() => ({ useCandidates: vi.fn() }));
const fieldsHook = vi.hoisted(() => ({ useCandidateFields: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/candidates",
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("./queries", () => queries);
vi.mock("@/lib/candidate-fields", () => fieldsHook);
vi.mock("@/lib/session", () => session);
vi.mock("./owner-filter", () => ({
  OwnerFilter: ({ value, onChange }: { value: string | undefined; onChange: (v: string | undefined) => void }) => (
    <div>
      <span>Owner filter: {value ?? "all"}</span>
      <button type="button" onClick={() => onChange("u2")}>
        Pick owner
      </button>
      <button type="button" onClick={() => onChange(undefined)}>
        Clear owner
      </button>
    </div>
  ),
}));
vi.mock("./candidate-import-sheet", () => ({
  CandidateImportSheet: ({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div>
        Import sheet open
        <button type="button" onClick={() => onOpenChange(false)}>
          Close import
        </button>
      </div>
    ) : null,
}));
vi.mock("./candidate-form-sheet", () => ({
  CandidateFormSheet: ({
    candidate,
    open,
    onOpenChange,
    onSaved,
  }: {
    candidate: { id: string; name: string } | null;
    open: boolean;
    onOpenChange: (o: boolean) => void;
    onSaved: (c: { id: string }) => void;
  }) =>
    open ? (
      <div>
        Form: {candidate ? `edit ${candidate.name}` : "new"}
        <button type="button" onClick={() => onSaved(candidate ?? { id: "c-new" })}>
          Save form
        </button>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close form
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          Keep form
        </button>
      </div>
    ) : null,
}));
vi.mock("./candidate-detail-sheet", () => ({
  CandidateDetailSheet: ({
    candidateId,
    onOpenChange,
    onEdit,
  }: {
    candidateId: string | null;
    onOpenChange: (o: boolean) => void;
    onEdit: (c: unknown) => void;
  }) =>
    candidateId ? (
      <div>
        Detail: {candidateId}
        <button type="button" onClick={() => onOpenChange(false)}>
          Close detail
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          Keep detail
        </button>
        <button type="button" onClick={() => onEdit({ id: candidateId, name: "Deepa Edit" })}>
          Edit detail
        </button>
      </div>
    ) : null,
}));

const ID = "123e4567-e89b-42d3-a456-426614174000";
const ID2 = "223e4567-e89b-42d3-a456-426614174000";

const candidate = (over: Record<string, unknown> = {}) =>
  ({
    id: "c1",
    code: 12,
    name: "Deepa Candidate",
    phone: "9876543210",
    email: null,
    currentCompany: "Deepa Textiles",
    experienceMonths: 30,
    currentCtcPaise: 45000000,
    expectedCtcPaise: 50000000,
    noticePeriodDays: 30,
    currentLocation: "Pune",
    archivedAt: null,
    vendor: null,
    vendorSeat: null,
    owner: { id: "u2", name: "Deepa Owner" },
    createdAt: "2026-11-06T19:00:00.000Z",
    ...over,
  }) as unknown as Candidate;

const page = (items: Candidate[], over: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE, ...over });
const ready = (data: unknown) => queries.useCandidates.mockReturnValue({ data, isPending: false, error: null, isFetching: false });

function setup(role = "MANAGER", search = "") {
  nav.search = search;
  session.useCurrentUser.mockReturnValue({ id: "me", role });
  const view = render(<CandidatesView />);
  return { user: userEvent.setup(), view };
}
const lastQuery = () => queries.useCandidates.mock.calls.at(-1)?.[0] as Record<string, unknown>;
const replaced = () => nav.replace.mock.calls.at(-1)?.[0] as string;

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  ready(page([candidate()]));
  fieldsHook.useCandidateFields.mockReturnValue({ data: { items: [] } });
});
afterEach(cleanup);

describe("Candidates list: access", () => {
  it("shows No access to a role that cannot open Candidates and never asks the API", () => {
    setup("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(screen.getByText(/Accounts can't open Candidates/)).toBeTruthy();
    expect(queries.useCandidates).not.toHaveBeenCalled();
  });

  it("shows the page title, purpose and the three header actions", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Candidates" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Candidates views" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add candidate" })).toBeTruthy();
  });
});

describe("Candidates list: rows", () => {
  it("prints each candidate with code, phone, company, experience, CTC, notice, location, owner and time in India", () => {
    setup();
    const row = screen.getByRole("row", { name: /Deepa Candidate/ });
    expect(within(row).getByText("CAND-0012")).toBeTruthy();
    expect(within(row).getByText("9876543210")).toBeTruthy();
    expect(within(row).getByText("Deepa Textiles")).toBeTruthy();
    expect(within(row).getByText("2.5 yrs")).toBeTruthy();
    expect(within(row).getByText("₹4,50,000")).toBeTruthy();
    expect(within(row).getByText("Expects ₹5,00,000")).toBeTruthy();
    expect(within(row).getByText("30 days")).toBeTruthy();
    expect(within(row).getByText("Pune")).toBeTruthy();
    expect(within(row).getByText("Deepa Owner")).toBeTruthy();
    // 19:00 UTC on 6 Nov is 00:30 on 7 Nov in India.
    expect(within(row).getByText(/7 Nov/)).toBeTruthy();
  });

  it("marks the signed-in user's own candidates", () => {
    ready(page([candidate({ owner: { id: "me", name: "Deepa Me" } })]));
    setup("RECRUITER");
    expect(screen.getByText("Deepa Me (you)")).toBeTruthy();
  });

  it("shows dashes for what is missing and Immediate for a zero notice", () => {
    ready(page([candidate({ currentCompany: null, experienceMonths: null, currentCtcPaise: null, expectedCtcPaise: null, noticePeriodDays: 0, currentLocation: null })]));
    setup();
    const row = screen.getByRole("row", { name: /Deepa Candidate/ });
    expect(within(row).getAllByText("—").length).toBe(4);
    expect(within(row).getByText("Immediate")).toBeTruthy();
    expect(within(row).queryByText(/Expects/)).toBeNull();
  });

  it("shows no notice dash when the notice is null", () => {
    ready(page([candidate({ noticePeriodDays: null })]));
    setup();
    expect(within(screen.getByRole("row", { name: /Deepa Candidate/ })).getAllByText("—").length).toBe(1);
  });

  it("names the vendor and the recruiter seat a candidate came through", () => {
    ready(page([candidate({ vendor: { id: "v1", name: "Deepa Staffing" }, vendorSeat: { name: "Deepa Seat" } }), candidate({ id: "c2", name: "Deepa Two", vendor: { id: "v1", name: "Deepa Staffing" } })]));
    setup("BOSS");
    expect(screen.getByText(/via Deepa Staffing \(Deepa Seat\)/)).toBeTruthy();
    expect(screen.getByText(/via Deepa Staffing$/)).toBeTruthy();
  });

  it("opens the candidate's detail when the name is clicked, and closes it", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Deepa Candidate/ }));
    expect(screen.getByText("Detail: c1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep detail" }));
    expect(screen.getByText("Detail: c1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close detail" }));
    expect(screen.queryByText("Detail: c1")).toBeNull();
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe("Candidates list: WhatsApp", () => {
  it("gives a Team Lead a WhatsApp link to the candidate's number", () => {
    setup("TL");
    const link = screen.getByRole("link", { name: "WhatsApp Deepa Candidate" });
    expect(link.getAttribute("href")).toBe("https://wa.me/919876543210");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("gives a Recruiter the link too", () => {
    setup("RECRUITER");
    expect(screen.getByRole("link", { name: "WhatsApp Deepa Candidate" })).toBeTruthy();
  });

  it("shows no link for the Owner or a Manager", () => {
    setup("BOSS");
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
    cleanup();
    setup("MANAGER");
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
  });

  it("shows no link for an archived candidate or a number that is not a mobile", () => {
    ready(page([candidate({ archivedAt: "2026-11-01T00:00:00.000Z" }), candidate({ id: "c2", name: "Deepa Landline", phone: "0221234567" })]));
    setup("TL");
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
  });
});

describe("Candidates list: query and filters from the URL", () => {
  it("asks for page 1 with no filters by default", () => {
    setup();
    expect(lastQuery()).toMatchObject({ q: undefined, location: undefined, maxNoticePeriodDays: undefined, ownerId: undefined, page: 1, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("reads search, location, notice, owner and page from the URL", () => {
    setup("MANAGER", "q=Deepa&location=Pune&notice=30&owner=u2&page=3");
    expect(lastQuery()).toMatchObject({ q: "Deepa", location: "Pune", maxNoticePeriodDays: 30, ownerId: "u2", page: 3 });
    expect((screen.getByRole("textbox", { name: "Search candidates" }) as HTMLInputElement).value).toBe("Deepa");
    expect((screen.getByRole("textbox", { name: "Filter by location" }) as HTMLInputElement).value).toBe("Pune");
    expect(screen.getByRole("combobox", { name: "Filter by notice period" }).textContent).toBe("Within 30 days");
  });

  it("ignores a notice that is not one of the choices", () => {
    setup("MANAGER", "notice=45");
    expect(lastQuery().maxNoticePeriodDays).toBeUndefined();
    expect(screen.getByRole("combobox", { name: "Filter by notice period" }).textContent).toBe("Any notice period");
  });

  it("treats a notice of 0 as a filter: can join at once", () => {
    setup("MANAGER", "notice=0");
    expect(lastQuery().maxNoticePeriodDays).toBe(0);
    expect(screen.getByRole("combobox", { name: "Filter by notice period" }).textContent).toBe("Can join at once");
  });

  it("sends the custom-field filter and sort only for live fields", () => {
    fieldsHook.useCandidateFields.mockReturnValue({
      data: { items: [{ id: "f1", label: "Shift", type: "TEXT", options: [], hint: null, hiddenFromRoles: [], requiredAtSubmission: false }] },
    });
    setup("MANAGER", "field=f1&fieldValue=Day&sort=f1&dir=desc");
    expect(lastQuery()).toMatchObject({ customField: "f1", customValue: "Day", sortField: "f1", sortDir: "desc" });
    expect(screen.getByRole("combobox", { name: "Filter by custom field" })).toBeTruthy();
  });

  it("submits search and location together, trimmed, and goes back to page 1", async () => {
    const { user } = setup("MANAGER", "page=2");
    await user.type(screen.getByRole("textbox", { name: "Search candidates" }), "  Deepa ");
    await user.type(screen.getByRole("textbox", { name: "Filter by location" }), "Pune{Enter}");
    expect(replaced()).toBe("/candidates?q=Deepa&location=Pune");
  });

  it("clears the search and the location when emptied", async () => {
    const { user } = setup("MANAGER", "q=Deepa&location=Pune&page=2");
    await user.clear(screen.getByRole("textbox", { name: "Search candidates" }));
    await user.clear(screen.getByRole("textbox", { name: "Filter by location" }));
    await user.type(screen.getByRole("textbox", { name: "Filter by location" }), "{Enter}");
    expect(replaced()).toBe("/candidates");
  });

  it("sets and clears the notice filter", async () => {
    const { user } = setup("MANAGER", "notice=30&page=2");
    await user.click(screen.getByRole("combobox", { name: "Filter by notice period" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Any notice period", "Can join at once", "Within 15 days", "Within 30 days", "Within 60 days", "Within 90 days"]);
    await user.click(screen.getByRole("option", { name: "Within 60 days" }));
    expect(replaced()).toBe("/candidates?notice=60");
    await user.click(screen.getByRole("combobox", { name: "Filter by notice period" }));
    await user.click(screen.getByRole("option", { name: "Any notice period" }));
    expect(replaced()).toBe("/candidates");
  });

  it("sets and clears the owner filter for a Manager", async () => {
    const { user } = setup("MANAGER", "page=2");
    await user.click(screen.getByRole("button", { name: "Pick owner" }));
    expect(replaced()).toBe("/candidates?owner=u2");
    await user.click(screen.getByRole("button", { name: "Clear owner" }));
    expect(replaced()).toBe("/candidates");
  });

  it("gives a Recruiter no owner filter and ignores an owner in the URL", () => {
    setup("RECRUITER", "owner=u2");
    expect(screen.queryByText(/Owner filter/)).toBeNull();
    expect(lastQuery().ownerId).toBeUndefined();
  });
});

describe("Candidates list: states", () => {
  it("shows a loading skeleton while the first page loads", () => {
    queries.useCandidates.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    setup();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("No candidates yet")).toBeNull();
  });

  it("shows the API's sentence when the list fails", () => {
    queries.useCandidates.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["The candidates list is unavailable."]), isFetching: false });
    setup();
    expect(screen.getByText("The candidates list is unavailable.")).toBeTruthy();
  });

  it("shows No access when the API refuses with 403", () => {
    queries.useCandidates.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["Nope."]), isFetching: false });
    setup();
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("invites the first candidate when there are none, and the button opens the form", async () => {
    ready(page([]));
    const { user } = setup();
    expect(screen.getByText("No candidates yet")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: "Add candidate" })[1]);
    expect(screen.getByText("Form: new")).toBeTruthy();
  });

  it("says no candidate matches when filters are on, with no add button in the empty state", () => {
    ready(page([]));
    setup("MANAGER", "q=Zed");
    expect(screen.getByText("No candidates match these filters")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add candidate" }).length).toBe(1);
  });

  it.each([["location=Pune"], ["notice=0"], ["owner=u2"]])("counts %s as a filter", (search) => {
    ready(page([]));
    setup("MANAGER", search);
    expect(screen.getByText("No candidates match these filters")).toBeTruthy();
  });

  it("counts a custom-field filter as a filter", () => {
    ready(page([]));
    fieldsHook.useCandidateFields.mockReturnValue({
      data: { items: [{ id: "f1", label: "Shift", type: "TEXT", options: [], hint: null, hiddenFromRoles: [], requiredAtSubmission: false }] },
    });
    setup("MANAGER", "field=f1&fieldValue=Day");
    expect(screen.getByText("No candidates match these filters")).toBeTruthy();
  });

  it("marks the table busy while a refetch runs", () => {
    queries.useCandidates.mockReturnValue({ data: page([candidate()]), isPending: false, error: null, isFetching: true });
    setup();
    expect(screen.getByRole("table").getAttribute("aria-busy")).toBe("true");
  });
});

describe("Candidates list: paging", () => {
  it("moves to the next page in the URL", async () => {
    ready(page([candidate()], { total: DEFAULT_PAGE_SIZE * 3 }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(replaced()).toBe("/candidates?page=2");
  });

  it("goes back to page 1 without a page key", async () => {
    ready(page([candidate()], { total: DEFAULT_PAGE_SIZE * 3, page: 2 }));
    const { user } = setup("MANAGER", "page=2");
    await user.click(screen.getByRole("button", { name: /prev/i }));
    expect(replaced()).toBe("/candidates");
  });

  it("sends a page past the end back to the last page", () => {
    ready(page([], { page: 9, total: DEFAULT_PAGE_SIZE * 2 }));
    setup("MANAGER", "page=9");
    expect(replaced()).toBe("/candidates?page=2");
  });

  it("sends a page past the end of a list that shrank to one page back to page 1", () => {
    ready(page([], { page: 3, total: 4 }));
    setup("MANAGER", "page=3");
    expect(replaced()).toBe("/candidates");
  });
});

describe("Candidates list: add, edit, import", () => {
  it("opens the add form, and closing it does not select a candidate", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    expect(screen.getByText("Form: new")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Keep form" }));
    expect(screen.getByText("Form: new")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close form" }));
    expect(screen.queryByText("Form: new")).toBeNull();
  });

  it("saving a new candidate just closes the form", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add candidate" }));
    await user.click(screen.getByRole("button", { name: "Save form" }));
    expect(screen.queryByText("Form: new")).toBeNull();
    expect(screen.queryByText(/Detail:/)).toBeNull();
  });

  it("editing from the detail swaps to the form, and saving returns to the candidate's detail", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Deepa Candidate/ }));
    await user.click(screen.getByRole("button", { name: "Edit detail" }));
    expect(screen.queryByText("Detail: c1")).toBeNull();
    expect(screen.getByText("Form: edit Deepa Edit")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save form" }));
    expect(screen.queryByText(/Form:/)).toBeNull();
    expect(screen.getByText("Detail: c1")).toBeTruthy();
  });

  it("opens and closes the import sheet", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(screen.getByText("Import sheet open")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close import" }));
    expect(screen.queryByText("Import sheet open")).toBeNull();
  });

  it("opens the add form from the dashboard's quick action and drops ?new from the URL", () => {
    setup("MANAGER", "new=1");
    expect(screen.getByText("Form: new")).toBeTruthy();
    expect(replaced()).toBe("/candidates");
  });
});

describe("Candidates list: ?candidate link", () => {
  it("opens the candidate named in the URL", () => {
    setup("MANAGER", `candidate=${ID}`);
    expect(screen.getByText(`Detail: ${ID}`)).toBeTruthy();
  });

  it("ignores a value that is not an id", () => {
    setup("MANAGER", "candidate=not-an-id");
    expect(screen.queryByText(/Detail:/)).toBeNull();
  });

  it("opens another candidate when the URL changes while the page is open, and ignores a bad one", () => {
    const { view } = setup("MANAGER", `candidate=${ID}`);
    nav.search = `candidate=${ID2}`;
    view.rerender(<CandidatesView />);
    expect(screen.getByText(`Detail: ${ID2}`)).toBeTruthy();
    nav.search = "candidate=junk";
    view.rerender(<CandidatesView />);
    expect(screen.getByText(`Detail: ${ID2}`)).toBeTruthy();
  });

  it("removes ?candidate from the URL when the detail closes", async () => {
    const { user } = setup("MANAGER", `candidate=${ID}&q=Deepa`);
    await user.click(screen.getByRole("button", { name: "Close detail" }));
    expect(replaced()).toBe("/candidates?q=Deepa");
  });

  it("submitting the search form by Enter does not reload the page", () => {
    setup();
    const form = screen.getByRole("search");
    expect(fireEvent.submit(form)).toBe(false);
  });
});
