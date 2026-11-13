// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { LeadsView } from "./leads-view";

const mocks = vi.hoisted(() => ({
  role: "MANAGER" as string,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  useLeads: vi.fn(),
  assignProps: vi.fn(),
  detailProps: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./queries", () => ({ useLeads: mocks.useLeads }));
vi.mock("./view-switch", () => ({ LeadsViewSwitch: () => null }));
vi.mock("./lead-form-sheet", () => ({
  LeadFormSheet: (p: { lead: { id: string } | null; open: boolean; onSaved: (l: { id: string }) => void }) =>
    p.open ? (
      <div>
        form sheet {p.lead?.id ?? "new"}
        <button type="button" onClick={() => p.onSaved({ id: "saved1" })}>save lead</button>
      </div>
    ) : null,
}));
vi.mock("./lead-import-sheet", () => ({ LeadImportSheet: (p: { open: boolean }) => (p.open ? <div>import sheet</div> : null) }));
vi.mock("./assign-lead-sheet", () => ({
  AssignLeadSheet: (p: { leads: { id: string }[] | null; onAssigned: (l: { id: string }[]) => void }) => {
    mocks.assignProps(p);
    return p.leads ? (
      <div>
        assign sheet {p.leads.map((l) => l.id).join(",")}
        <button type="button" onClick={() => p.onAssigned(p.leads ?? [])}>assigned</button>
      </div>
    ) : null;
  },
}));
vi.mock("./lead-detail-sheet", () => ({
  LeadDetailSheet: (p: { leadId: string | null; onEdit: (l: { id: string }) => void; onAssign: (l: { id: string }) => void }) =>
    p.leadId ? (
      <div>
        detail {p.leadId}
        <button type="button" onClick={() => p.onEdit({ id: p.leadId ?? "" })}>detail edit</button>
        <button type="button" onClick={() => p.onAssign({ id: p.leadId ?? "" })}>detail assign</button>
      </div>
    ) : null,
}));

const lead = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  name: "Deepa One",
  phone: "9876543210",
  source: "NAUKRI",
  skills: "Java",
  experienceMonths: 30,
  location: "Pune",
  // 19:30 UTC on 12 Nov is 01:00 on 13 Nov in India
  createdAt: "2026-11-12T19:30:00.000Z",
  owner: { id: "me", name: "Deepa Me" },
  candidate: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 20, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

const show = (role = "MANAGER", query = "", result: unknown = page([lead(), lead({ id: "l2", name: "Deepa Two", skills: null, experienceMonths: null, location: null, owner: { id: "u3", name: "Deepa Three" }, candidate: { id: "c1", code: 12 } })])) => {
  mocks.role = role;
  mocks.params = new URLSearchParams(query);
  mocks.useLeads.mockReturnValue(result);
  return render(<LeadsView />);
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("LeadsView access and reading", () => {
  it("shows No access to a role outside the module and never calls the API", () => {
    show("ACCOUNTS");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useLeads).not.toHaveBeenCalled();
  });

  it("asks for the page with the URL filters; unknown values are ignored", () => {
    show("MANAGER", "q=deepa&source=NAUKRI&status=OPEN");
    expect(mocks.useLeads).toHaveBeenCalledWith({ q: "deepa", source: "NAUKRI", status: "OPEN", page: 1, pageSize: 20 });
    cleanup();
    show("MANAGER", "source=NOPE&status=NOPE");
    expect(mocks.useLeads).toHaveBeenLastCalledWith({ q: undefined, source: undefined, status: undefined, page: 1, pageSize: 20 });
  });

  it("prints each lead: contact, source, skills, experience, place, India date, who added it and status", () => {
    show();
    const rows = screen.getAllByRole("row");
    const first = within(rows[1]!);
    expect(first.getByText("Deepa One")).toBeTruthy();
    expect(first.getByText("9876543210")).toBeTruthy();
    expect(first.getByText("Naukri")).toBeTruthy();
    expect(first.getByText("Java")).toBeTruthy();
    expect(first.getByText("2.5 yrs")).toBeTruthy();
    expect(first.getByText("13 Nov 2026")).toBeTruthy();
    expect(first.getByText("By you")).toBeTruthy();
    expect(first.getByText("Open")).toBeTruthy();
    const second = within(rows[2]!);
    expect(second.getByText("By Deepa Three")).toBeTruthy();
    expect(second.getAllByText("—")).toHaveLength(3);
    expect(second.getByText(/CAND-0012/)).toBeTruthy();
  });

  it("shows skeletons while loading, the API error on failure", () => {
    const loading = show("MANAGER", "", { data: undefined, isPending: true, error: null, isFetching: true });
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    show("MANAGER", "", { data: undefined, isPending: false, error: new ApiError(500, ["Leads failed."]), isFetching: false });
    expect(screen.getByText(/Leads failed\./)).toBeTruthy();
  });

  it("empty state offers Add lead when unfiltered, and a hint when filtered", async () => {
    const user = userEvent.setup();
    const view = show("MANAGER", "", page([]));
    expect(screen.getByText("No leads yet")).toBeTruthy();
    await user.click(screen.getAllByRole("button", { name: /Add lead/ })[1]!);
    expect(screen.getByText("form sheet new")).toBeTruthy();
    view.unmount();
    show("MANAGER", "q=zzz", page([]));
    expect(screen.getByText("No leads match these filters")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add lead/ })).toHaveLength(1);
  });

  it("pages through the page param; page 1 clears it", async () => {
    const user = userEvent.setup();
    show("MANAGER", "", page([lead()], { total: 45, page: 2 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("LeadsView filters", () => {
  it("searches, filters by source and status, and resets the page", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByRole("textbox", { name: "Search leads" }), "pune{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "pune", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by source" }));
    await user.click(screen.getByRole("option", { name: "LinkedIn" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ source: "LINKEDIN", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "Candidate" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "CONVERTED", page: null });
  });

  it("All sources and All statuses clear the filters", async () => {
    const user = userEvent.setup();
    show("MANAGER", "source=NAUKRI&status=OPEN");
    await user.click(screen.getByRole("combobox", { name: "Filter by source" }));
    await user.click(screen.getByRole("option", { name: "All sources" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ source: null, page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "All statuses" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, page: null });
  });
});

describe("LeadsView sheets and selection", () => {
  it("opens the import sheet and the add form", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Import CSV/ }));
    expect(screen.getByText("import sheet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Add lead/ }));
    expect(screen.getByText("form sheet new")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "save lead" }));
    expect(screen.getByText("detail saved1")).toBeTruthy();
    expect(screen.queryByText(/form sheet/)).toBeNull();
  });

  it("opens a lead, then edit or assign from its sheet", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /^Deepa One\s?9876543210$/ }));
    expect(screen.getByText("detail l1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "detail edit" }));
    expect(screen.getByText("form sheet l1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Deepa Two\s?9876543210$/ }));
    await user.click(screen.getByRole("button", { name: "detail assign" }));
    expect(screen.getByText("assign sheet l2")).toBeTruthy();
  });

  it("assigns one lead from its row", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Assign Deepa One to a requirement" }));
    expect(screen.getByText("assign sheet l1")).toBeTruthy();
  });

  it("ticks leads, shows the count, selects the page, clears, and assigns the ticked", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select all leads on this page" }) as HTMLInputElement).indeterminate).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "Select all leads on this page" }));
    expect(screen.getByText("2 selected")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Assign to requirement" }));
    expect(screen.getByText("assign sheet l2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "assigned" }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it("the header checkbox unticks everything when all are ticked, and Clear empties the selection", async () => {
    const user = userEvent.setup();
    show();
    const all = screen.getByRole("checkbox", { name: "Select all leads on this page" });
    await user.click(all);
    await user.click(all);
    expect(screen.queryByText(/selected/)).toBeNull();
    await user.click(all);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/selected/)).toBeNull();
  });
});
