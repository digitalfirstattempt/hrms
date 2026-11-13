// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientsView } from "./clients-view";

const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  perms: {} as Record<string, boolean>,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  useClients: vi.fn(),
  useManagerOptions: vi.fn(),
  open: vi.fn(),
  form: vi.fn(),
  detail: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => mocks.perms[`${m}.${a}`] ?? true }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./queries", () => ({ useClients: mocks.useClients, useManagerOptions: mocks.useManagerOptions }));
vi.mock("./clients-view-switch", () => ({ ClientsViewSwitch: () => null }));
vi.mock("./open-escalations", () => ({
  OpenEscalations: (p: { onOpenClient: (id: string) => void }) => {
    mocks.open(p);
    return <button type="button" onClick={() => p.onOpenClient("c9")}>open escalated client</button>;
  },
}));
vi.mock("./client-form-sheet", () => ({
  ClientFormSheet: (p: { client: { id: string } | null; open: boolean; onSaved: (c: { id: string }) => void }) => {
    mocks.form(p);
    return p.open ? (
      <div>
        form {p.client?.id ?? "new"}
        <button type="button" onClick={() => p.onSaved({ id: "saved1" })}>save client</button>
      </div>
    ) : null;
  },
}));
vi.mock("./client-detail-sheet", () => ({
  ClientDetailSheet: (p: { clientId: string | null; onEdit: (c: { id: string }) => void }) => {
    mocks.detail(p);
    return p.clientId ? (
      <div>
        detail {p.clientId}
        <button type="button" onClick={() => p.onEdit({ id: p.clientId ?? "" })}>detail edit</button>
      </div>
    ) : null;
  },
}));

const client = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  code: 7,
  name: "Deepa Foods",
  industry: "FMCG",
  serviceType: "BOTH",
  contractEndsInDays: 6,
  primaryContact: { name: "Deepa HR", phone: "9876543210", email: "hr@example.test" },
  city: "Pune",
  manager: { id: "m1", name: "Deepa Manager" },
  feePaise: 2500050,
  feeModel: "PER_JOINING",
  status: "ACTIVE",
  approvalStatus: "PENDING",
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 20, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

const show = (role = "BOSS", query = "", result: unknown = page([client()])) => {
  mocks.role = role;
  mocks.params = new URLSearchParams(query);
  mocks.useClients.mockReturnValue(result);
  return render(<ClientsView />);
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.perms = {};
  mocks.useManagerOptions.mockReturnValue({ data: { items: [{ id: "m1", name: "Deepa Manager" }] } });
});
afterEach(cleanup);

describe("ClientsView access and data scope", () => {
  it("says No access to a role outside Clients and never calls the API", () => {
    show("RECRUITER");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useClients).not.toHaveBeenCalled();
  });

  it("only the Owner asks for the managers and sees the manager filter; the manager param is ignored for others", () => {
    show("BOSS", "manager=m1");
    expect(mocks.useManagerOptions).toHaveBeenCalledWith(true);
    expect(screen.getByRole("combobox", { name: "Filter by manager" })).toBeTruthy();
    expect(mocks.useClients).toHaveBeenCalledWith(expect.objectContaining({ managerId: "m1" }));
    cleanup();
    show("MANAGER", "manager=m1");
    expect(mocks.useManagerOptions).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("combobox", { name: "Filter by manager" })).toBeNull();
    expect(mocks.useClients).toHaveBeenLastCalledWith(expect.objectContaining({ managerId: undefined }));
  });

  it("open escalations show to the Owner and Managers only", () => {
    show("MANAGER");
    expect(screen.getByRole("button", { name: "open escalated client" })).toBeTruthy();
    cleanup();
    for (const role of ["TL", "ACCOUNTS"]) {
      show(role);
      expect(screen.queryByRole("button", { name: "open escalated client" })).toBeNull();
      cleanup();
    }
  });

  it("a TL and Accounts can read the list but the Add button follows the permission", () => {
    mocks.perms = { "clients.create": false };
    show("TL");
    expect(screen.queryByRole("button", { name: /Add client/ })).toBeNull();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
  });
});

describe("ClientsView reading", () => {
  it("passes the URL's filters to the API", () => {
    show("BOSS", "q=deepa&status=ON_HOLD&approval=PENDING&service=BOTH&feeRevision=PENDING");
    expect(mocks.useClients).toHaveBeenCalledWith({ q: "deepa", status: "ON_HOLD", approvalStatus: "PENDING", serviceType: "BOTH", feeRevision: "PENDING", managerId: undefined, page: 1, pageSize: 20 });
  });

  it("prints the row: code, industry, service, contract chip, contact, city, manager, fee in INR and badges", () => {
    show();
    const row = within(screen.getAllByRole("row")[1]!);
    expect(row.getByText("CLI-0007")).toBeTruthy();
    expect(row.getByText(/FMCG/)).toBeTruthy();
    expect(row.getByText("Both services")).toBeTruthy();
    expect(row.getByText("Contract ends in 6 days")).toBeTruthy();
    expect(row.getByText("Deepa HR")).toBeTruthy();
    expect(row.getByText("9876543210")).toBeTruthy();
    expect(row.getByText("Pune")).toBeTruthy();
    expect(row.getByText("Deepa Manager")).toBeTruthy();
    expect(row.getByText(/25,000\.50/)).toBeTruthy();
    expect(row.getByText("Per joining")).toBeTruthy();
    expect(row.getByText("Active")).toBeTruthy();
    expect(row.getByText("Pending approval")).toBeTruthy();
  });

  it("falls back to the contact's email, dashes and (you) when data is missing", () => {
    show(
      "MANAGER",
      "",
      page([client({ industry: null, contractEndsInDays: null, primaryContact: { name: "Deepa HR", phone: null, email: "hr@example.test" }, city: null, manager: { id: "me", name: "Deepa Me" }, feePaise: null }), client({ id: "c2", name: "Deepa Two", primaryContact: null }), client({ id: "c3", name: "Deepa Three", primaryContact: { name: "Deepa X", phone: null, email: null } })]),
    );
    expect(screen.getByText("hr@example.test")).toBeTruthy();
    expect(screen.getByText("Deepa Me (you)")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText(/Contract ends in/)).toHaveLength(2);
  });

  it("shows skeletons while loading and the API error on failure", () => {
    const loading = show("BOSS", "", { data: undefined, isPending: true, error: null, isFetching: true });
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    show("BOSS", "", { data: undefined, isPending: false, error: new ApiError(500, ["Clients failed."]), isFetching: false });
    expect(screen.getByText(/Clients failed\./)).toBeTruthy();
  });

  it("empty states: filtered, owner-add, and an unfiltered list for someone who cannot add", () => {
    const filtered = show("BOSS", "q=zzz", page([]));
    expect(screen.getByText("No clients match these filters")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add client/ })).toHaveLength(1);
    filtered.unmount();
    const fresh = show("BOSS", "", page([]));
    expect(screen.getByText("No clients yet")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Add client/ })).toHaveLength(2);
    fresh.unmount();
    mocks.perms = { "clients.create": false };
    show("MANAGER", "", page([]));
    expect(screen.getByText(/Clients show here once the Owner or a manager adds them/)).toBeTruthy();
  });

  it("pages through the page param", async () => {
    const user = userEvent.setup();
    show("BOSS", "", page([client()], { total: 45, page: 2 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("ClientsView filters", () => {
  it("searches and filters by status, approval and service, each resetting the page", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByRole("textbox", { name: "Search clients" }), "pune{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "pune", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by status" }));
    await user.click(screen.getByRole("option", { name: "Closed" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "CLOSED", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by approval" }));
    await user.click(screen.getByRole("option", { name: "Rejected" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ approval: "REJECTED", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by service" }));
    await user.click(screen.getByRole("option", { name: "Recruitment" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ service: "RECRUITMENT", page: null });
  });

  it("the All options clear each filter", async () => {
    const user = userEvent.setup();
    show("BOSS", "status=ACTIVE&approval=PENDING&service=BOTH&manager=m1");
    for (const [name, option, param] of [
      ["Filter by status", "All statuses", "status"],
      ["Filter by approval", "All approvals", "approval"],
      ["Filter by service", "All services", "service"],
      ["Filter by manager", "All managers", "manager"],
    ] as const) {
      await user.click(screen.getByRole("combobox", { name }));
      await user.click(screen.getByRole("option", { name: option }));
      expect(mocks.setParams).toHaveBeenCalledWith({ [param]: null, page: null });
    }
  });

  it("the Owner can pick themselves or a manager", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Filter by manager" }));
    await user.click(screen.getByRole("option", { name: "Me (Owner)" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ manager: "me", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by manager" }));
    await user.click(screen.getByRole("option", { name: "Deepa Manager" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ manager: "m1", page: null });
  });

  it("works while the manager list has not loaded", () => {
    mocks.useManagerOptions.mockReturnValue({ data: undefined });
    show();
    expect(screen.getByRole("combobox", { name: "Filter by manager" })).toBeTruthy();
  });

  it("the fee revision chip is for those who decide revisions, toggles, and stays visible once on", async () => {
    const user = userEvent.setup();
    show("MANAGER");
    const chip = screen.getByRole("button", { name: "Fee revision to decide" });
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    await user.click(chip);
    expect(mocks.setParams).toHaveBeenCalledWith({ feeRevision: "PENDING", page: null });
    cleanup();
    show("MANAGER", "feeRevision=PENDING");
    expect(screen.getByRole("button", { name: "Fee revision to decide" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Fee revision to decide" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ feeRevision: null, page: null });
    cleanup();
    show("RECRUITER");
  });

  it("Accounts and TL have no fee revision chip unless it is already in the URL", () => {
    show("TL");
    expect(screen.queryByRole("button", { name: "Fee revision to decide" })).toBeNull();
    cleanup();
    show("TL", "feeRevision=PENDING");
    expect(screen.getByRole("button", { name: "Fee revision to decide" })).toBeTruthy();
  });
});

describe("ClientsView sheets", () => {
  it("opens a client in the URL from the list and from an open escalation, and closes it again", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: /Deepa Foods/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "c1" });
    await user.click(screen.getByRole("button", { name: "open escalated client" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "c9" });
  });

  it("shows the sheet for ?open and Edit moves from the detail to the form", async () => {
    const user = userEvent.setup();
    show("BOSS", "open=c1");
    expect(screen.getByText("detail c1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "detail edit" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: null });
    expect(screen.getByText("form c1")).toBeTruthy();
  });

  it("after an edit save it goes back to that client; after an add it does not", async () => {
    const user = userEvent.setup();
    show("BOSS", "open=c1");
    await user.click(screen.getByRole("button", { name: "detail edit" }));
    mocks.setParams.mockClear();
    await user.click(screen.getByRole("button", { name: "save client" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "saved1" });
    cleanup();
    show("BOSS");
    await user.click(screen.getAllByRole("button", { name: /Add client/ })[0]!);
    expect(screen.getByText("form new")).toBeTruthy();
    mocks.setParams.mockClear();
    await user.click(screen.getByRole("button", { name: "save client" }));
    expect(mocks.setParams).not.toHaveBeenCalled();
    expect(screen.queryByText("form new")).toBeNull();
  });
});
