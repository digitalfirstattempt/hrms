// @vitest-environment jsdom
import { canAccess, DEFAULT_PAGE_SIZE, NAV, REQUIREMENT_APPROVAL_LABEL, REQUIREMENT_PRIORITY_LABEL, REQUIREMENT_STATUS_LABEL, type Role } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";
import { RequirementsView } from "./requirements-view";

const q = vi.hoisted(() => ({ useRequirements: vi.fn() }));
const me = vi.hoisted(() => ({ role: "BOSS" as Role }));
const url = vi.hoisted(() => ({ params: new URLSearchParams(), setParams: vi.fn(), openCreate: undefined as undefined | (() => void), createEnabled: undefined as boolean | undefined }));
const clamp = vi.hoisted(() => ({ onPage: undefined as undefined | ((p: number) => void) }));
vi.mock("./queries", () => q);
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: me.role }) }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: url.params, page: Number(url.params.get("page")) || 1, setParams: url.setParams }),
}));
vi.mock("@/lib/quick-action", () => ({
  useOpenCreateFromUrl: (enabled: boolean, open: () => void) => {
    url.createEnabled = enabled;
    url.openCreate = open;
  },
}));
vi.mock("@/lib/pagination", () => ({
  useClampPage: (_data: unknown, onPage: (p: number) => void) => {
    clamp.onPage = onPage;
  },
}));
vi.mock("./assignee-filter", () => ({
  AssigneeFilter: ({ value, onChange }: { value?: string; onChange: (v?: string) => void }) => (
    <button type="button" onClick={() => onChange(value ? undefined : "u9")}>
      assignee filter {value ?? "none"}
    </button>
  ),
}));
vi.mock("./client-filter", () => ({
  ClientFilter: ({ value, onChange }: { value?: string; onChange: (v?: string) => void }) => (
    <button type="button" onClick={() => onChange(value ? undefined : "c9")}>
      client filter {value ?? "none"}
    </button>
  ),
}));
vi.mock("./vacancy-inventory", () => ({ VacancyInventory: () => <p>inventory</p> }));
vi.mock("./requirement-detail-sheet", () => ({
  RequirementDetailSheet: ({ requirementId, onOpenChange, onEdit }: { requirementId: string | null; onOpenChange: (o: boolean) => void; onEdit: (r: Requirement) => void }) =>
    requirementId ? (
      <div role="dialog" aria-label="Detail">
        <p>detail of {requirementId}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close detail
        </button>
        <button type="button" onClick={() => onEdit({ id: requirementId, title: "Edited" } as Requirement)}>
          Edit from detail
        </button>
      </div>
    ) : null,
}));
vi.mock("./requirement-form-sheet", () => ({
  RequirementFormSheet: ({ requirement, open, onOpenChange, onSaved }: { requirement: Requirement | null; open: boolean; onOpenChange: (o: boolean) => void; onSaved: (r: Requirement) => void }) =>
    open ? (
      <div role="dialog" aria-label="Form">
        <p>{requirement ? `editing ${requirement.title}` : "adding"}</p>
        <button type="button" onClick={() => onOpenChange(false)}>
          Close form
        </button>
        <button type="button" onClick={() => onSaved({ id: "saved1" } as Requirement)}>
          Save form
        </button>
      </div>
    ) : null,
}));

const row = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    code: 7,
    title: "Support executive",
    location: "Pune",
    openings: 4,
    status: "OPEN",
    priority: "HIGH",
    approvalStatus: "PENDING",
    feePaise: 2500000,
    createdAt: new Date(Date.now() - 3 * 86400000).toISOString(),
    client: { id: "c1", name: "Deepa Textiles" },
    assignments: [],
    ...over,
  }) as unknown as Requirement;

const page = (items: Requirement[], over: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: DEFAULT_PAGE_SIZE, ...over },
  isPending: false,
  isFetching: false,
  error: null,
});

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  me.role = "BOSS";
  url.params = new URLSearchParams();
  q.useRequirements.mockReturnValue(page([row()]));
});
afterEach(cleanup);

describe("RequirementsView access", () => {
  it("shows the list with the Add button for the Owner", () => {
    render(<RequirementsView />);
    expect(screen.getByRole("button", { name: /Add requirement/ })).toBeTruthy();
    expect(screen.getByText("inventory")).toBeTruthy();
    expect(screen.getByText("Support executive")).toBeTruthy();
  });

  it("gives a Recruiter the list without Add, the client filter or the assignee filter", () => {
    me.role = "RECRUITER";
    render(<RequirementsView />);
    expect(screen.queryByRole("button", { name: /Add requirement/ })).toBeNull();
    expect(screen.queryByText(/client filter/)).toBeNull();
    expect(screen.queryByText(/assignee filter/)).toBeNull();
    expect(screen.queryByText("Fee")).toBeNull();
  });

  it("keeps a Recruiter's client and assignee out of the query even if the URL has them", () => {
    me.role = "RECRUITER";
    url.params = new URLSearchParams("client=c1&assignee=u1");
    render(<RequirementsView />);
    const params = q.useRequirements.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params.clientId).toBeUndefined();
    expect(params.assigneeId).toBeUndefined();
  });

  it("gives a Team Lead the assignee filter but no Add button", () => {
    me.role = "TL";
    render(<RequirementsView />);
    expect(screen.getByText(/assignee filter/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add requirement/ })).toBeNull();
  });

  it("shows Accounts No access and never loads requirements, because NAV closes the module to that role", () => {
    const item = NAV.flatMap((section) => section.items).find((entry) => entry.slug === "requirements");
    expect(item && canAccess("ACCOUNTS", item)).toBe(false);
    me.role = "ACCOUNTS";
    render(<RequirementsView />);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(q.useRequirements).not.toHaveBeenCalled();
  });
});

describe("RequirementsView table", () => {
  it("shows a row's fields, the fee, age and badges", () => {
    render(<RequirementsView />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("REQ-0007")).toBeTruthy();
    expect(within(table).getByText(/· Pune/)).toBeTruthy();
    expect(within(table).getByText("Deepa Textiles")).toBeTruthy();
    expect(within(table).getByText("No one yet")).toBeTruthy();
    expect(within(table).getByText(REQUIREMENT_PRIORITY_LABEL.HIGH)).toBeTruthy();
    expect(within(table).getByText(REQUIREMENT_STATUS_LABEL.OPEN)).toBeTruthy();
    expect(within(table).getByText(REQUIREMENT_APPROVAL_LABEL.PENDING)).toBeTruthy();
    expect(within(table).getByText("Fee")).toBeTruthy();
    expect(within(table).getByText("3 days")).toBeTruthy();
  });

  it("says Client's fee for a requirement without its own fee, and leaves out a missing location", () => {
    q.useRequirements.mockReturnValue(page([row({ feePaise: null, location: null })]));
    render(<RequirementsView />);
    expect(screen.getByText("Client's fee")).toBeTruthy();
    expect(screen.queryByText(/· /)).toBeNull();
  });

  it("names the first two assignees, marks the caller and counts the rest", () => {
    const a = (id: string, name: string) => ({ user: { id, name } });
    q.useRequirements.mockReturnValue(page([row({ assignments: [a("me", "Deepa Owner"), a("u2", "Deepa Two"), a("u3", "Deepa Three"), a("u4", "Deepa Four")] })]));
    render(<RequirementsView />);
    expect(screen.getByText(/Deepa Owner \(you\), Deepa Two/)).toBeTruthy();
    expect(screen.queryByText(/Deepa Three/)).toBeNull();
    expect(screen.getByText("+2 more")).toBeTruthy();
  });

  it("shows two assignees without a +N more", () => {
    const a = (id: string, name: string) => ({ user: { id, name } });
    q.useRequirements.mockReturnValue(page([row({ assignments: [a("u1", "Deepa One"), a("u2", "Deepa Two")] })]));
    render(<RequirementsView />);
    expect(screen.queryByText(/more/)).toBeNull();
  });

  it("marks the table busy while the next page loads", () => {
    q.useRequirements.mockReturnValue({ ...page([row()]), isFetching: true });
    render(<RequirementsView />);
    expect(screen.getByRole("table").getAttribute("aria-busy")).toBe("true");
  });

  it("opens the detail sheet from a row, and closes it", async () => {
    const user = userEvent.setup();
    render(<RequirementsView />);
    await user.click(screen.getByRole("button", { name: /Support executive/ }));
    expect(screen.getByText("detail of r1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close detail" }));
    expect(screen.queryByText("detail of r1")).toBeNull();
  });

  it("goes from the detail sheet to the edit form, and back to the detail after saving", async () => {
    const user = userEvent.setup();
    render(<RequirementsView />);
    await user.click(screen.getByRole("button", { name: /Support executive/ }));
    await user.click(screen.getByRole("button", { name: "Edit from detail" }));
    expect(screen.queryByText("detail of r1")).toBeNull();
    expect(screen.getByText("editing Edited")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save form" }));
    expect(screen.getByText("detail of saved1")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Form" })).toBeNull();
  });
});

describe("RequirementsView states", () => {
  it("shows a loading skeleton, no table", () => {
    q.useRequirements.mockReturnValue({ data: undefined, isPending: true, isFetching: true, error: null });
    render(<RequirementsView />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("No requirements yet")).toBeNull();
  });

  it("shows the API's sentence on a failure", () => {
    q.useRequirements.mockReturnValue({ data: undefined, isPending: false, isFetching: false, error: new ApiError(500, ["The server is down."]) });
    render(<RequirementsView />);
    expect(screen.getByText("The server is down.")).toBeTruthy();
  });

  it("invites the Owner to add the first requirement, and the button opens the form", async () => {
    q.useRequirements.mockReturnValue(page([]));
    const user = userEvent.setup();
    render(<RequirementsView />);
    expect(screen.getByText("No requirements yet")).toBeTruthy();
    expect(screen.getByText(/Add a requirement for a client/)).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: /Add requirement/ })[1] as HTMLElement);
    expect(screen.getByText("adding")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close form" }));
    expect(screen.queryByRole("dialog", { name: "Form" })).toBeNull();
  });

  it("tells a Recruiter that requirements show once assigned", () => {
    me.role = "RECRUITER";
    q.useRequirements.mockReturnValue(page([]));
    render(<RequirementsView />);
    expect(screen.getByText("Requirements show here once you are assigned to one.")).toBeTruthy();
  });

  it("says no requirement matches when filtered, with no add action", () => {
    url.params = new URLSearchParams("status=CLOSED");
    q.useRequirements.mockReturnValue(page([]));
    render(<RequirementsView />);
    expect(screen.getByText("No requirements match these filters")).toBeTruthy();
    expect(screen.getByText("Try another client, status, approval, priority or search.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add requirement/ })).toHaveLength(1);
  });
});

describe("RequirementsView filters and URL", () => {
  it("sends the URL's filters and page to the API", () => {
    url.params = new URLSearchParams("q=deepa&client=c1&status=ON_HOLD&priority=LOW&approval=APPROVED&assignee=u1&page=3");
    render(<RequirementsView />);
    expect(q.useRequirements).toHaveBeenCalledWith({
      q: "deepa",
      clientId: "c1",
      status: "ON_HOLD",
      priority: "LOW",
      approval: "APPROVED",
      assigneeId: "u1",
      page: 3,
      pageSize: DEFAULT_PAGE_SIZE,
    });
  });

  it("ignores a status, priority or approval in the URL that is not a real one", () => {
    url.params = new URLSearchParams("status=BOGUS&priority=BOGUS&approval=BOGUS");
    render(<RequirementsView />);
    const params = q.useRequirements.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(params.status).toBeUndefined();
    expect(params.priority).toBeUndefined();
    expect(params.approval).toBeUndefined();
  });

  it("searches, resetting the page", async () => {
    const user = userEvent.setup();
    render(<RequirementsView />);
    await user.type(screen.getByRole("textbox", { name: "Search requirements" }), "support{Enter}");
    expect(url.setParams).toHaveBeenCalledWith({ q: "support", page: null });
  });

  it.each([
    ["Filter by status", REQUIREMENT_STATUS_LABEL.CLOSED, { status: "CLOSED", page: null }],
    ["Filter by approval", REQUIREMENT_APPROVAL_LABEL.REJECTED, { approval: "REJECTED", page: null }],
    ["Filter by priority", REQUIREMENT_PRIORITY_LABEL.LOW, { priority: "LOW", page: null }],
  ])("%s writes the choice to the URL and resets the page", async (name, option, expected) => {
    const user = userEvent.setup();
    render(<RequirementsView />);
    await user.click(screen.getByRole("combobox", { name }));
    await user.click(screen.getByRole("option", { name: option }));
    expect(url.setParams).toHaveBeenCalledWith(expected);
  });

  it.each([
    ["status=CLOSED", "Filter by status", "All statuses", { status: null, page: null }],
    ["approval=REJECTED", "Filter by approval", "All approvals", { approval: null, page: null }],
    ["priority=LOW", "Filter by priority", "All priorities", { priority: null, page: null }],
  ])("clears %s with the all row", async (search, name, all, expected) => {
    url.params = new URLSearchParams(search);
    const user = userEvent.setup();
    render(<RequirementsView />);
    await user.click(screen.getByRole("combobox", { name }));
    await user.click(screen.getByRole("option", { name: all }));
    expect(url.setParams).toHaveBeenCalledWith(expected);
  });

  it("sets and clears the client and assignee filters", async () => {
    const user = userEvent.setup();
    const view = render(<RequirementsView />);
    await user.click(screen.getByRole("button", { name: "client filter none" }));
    expect(url.setParams).toHaveBeenCalledWith({ client: "c9", page: null });
    await user.click(screen.getByRole("button", { name: "assignee filter none" }));
    expect(url.setParams).toHaveBeenCalledWith({ assignee: "u9", page: null });
    view.unmount();
    url.params = new URLSearchParams("client=c1&assignee=u1");
    render(<RequirementsView />);
    await user.click(screen.getByRole("button", { name: "client filter c1" }));
    expect(url.setParams).toHaveBeenCalledWith({ client: null, page: null });
    await user.click(screen.getByRole("button", { name: "assignee filter u1" }));
    expect(url.setParams).toHaveBeenCalledWith({ assignee: null, page: null });
  });

  it("pages with Next and back to page 1 clears the page key", async () => {
    q.useRequirements.mockReturnValue(page([row()], { total: 60, page: 2 }));
    url.params = new URLSearchParams("page=2");
    const user = userEvent.setup();
    render(<RequirementsView />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("sends a page past the end back through the clamp", () => {
    render(<RequirementsView />);
    act(() => clamp.onPage?.(4));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: "4" });
    act(() => clamp.onPage?.(1));
    expect(url.setParams).toHaveBeenLastCalledWith({ page: null });
  });

  it("opens the add form from the dashboard's quick action only for roles that may write", () => {
    render(<RequirementsView />);
    expect(url.createEnabled).toBe(true);
    act(() => url.openCreate?.());
    expect(screen.getByText("adding")).toBeTruthy();
    cleanup();
    me.role = "TL";
    render(<RequirementsView />);
    expect(url.createEnabled).toBe(false);
  });
});
