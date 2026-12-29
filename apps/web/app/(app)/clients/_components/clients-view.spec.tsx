// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientsView } from "./clients-view";

const mocks = vi.hoisted(() => ({ role: "MANAGER", perms: {} as Record<string, boolean>, items: [] as unknown[], fields: [] as unknown[], url: "", asked: {} as Record<string, unknown>, setParams: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/custom-field-list", () => ({ useCustomFields: (entity: string) => ({ data: entity === "CLIENT" ? { items: mocks.fields } : undefined }) }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => mocks.perms[`${m}.${a}`] ?? true }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(mocks.url), page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("./queries", () => ({
  useClients: (params: Record<string, unknown>) => {
    mocks.asked = params;
    return { data: { items: mocks.items, page: 1, pageSize: 20, total: mocks.items.length }, isPending: false, error: null, isFetching: false };
  },
  useManagerOptions: () => ({ data: undefined }),
  useOnboardingOwnerOptions: () => ({ data: undefined }),
}));
vi.mock("./client-detail-sheet", () => ({
  ClientDetailSheet: ({ onEdit }: { onEdit: (client: unknown) => void }) => (
    <button type="button" onClick={() => onEdit({ id: "c1", name: "Deepa Textiles" })}>
      Fake edit
    </button>
  ),
}));
vi.mock("./open-escalations", () => ({ OpenEscalations: () => null }));
vi.mock("./client-form-sheet", () => ({
  ClientFormSheet: ({ client, onOpenChange, onSaved }: { client: { name: string }; onOpenChange: (open: boolean) => void; onSaved: (saved: unknown) => void }) => (
    <div data-testid="client-form-sheet">
      {client.name}
      <button type="button" onClick={() => onSaved({ id: "c1", name: "Deepa Textiles" })}>
        Fake save
      </button>
      <button type="button" onClick={() => onOpenChange(false)}>
        Fake close
      </button>
    </div>
  ),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.perms = {};
  mocks.items = [];
  mocks.fields = [];
  mocks.url = "";
  mocks.setParams.mockReset();
});
afterEach(cleanup);

describe("ClientsView permissions", () => {
  it("shows Add client and opens the edit sheet on the client when create and edit are allowed", async () => {
    const user = userEvent.setup();
    render(<ClientsView />);
    expect(screen.getAllByRole("link", { name: /Add client/ }).length).toBeGreaterThan(0);
    expect(screen.getByText(/Add your first client/)).toBeTruthy();
    // Edit only (T-2447b): no sheet until a client is being edited.
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Fake edit" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: null });
    expect(screen.getByTestId("client-form-sheet").textContent).toContain("Deepa Textiles");
    await user.click(screen.getByRole("button", { name: "Fake close" }));
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
  });

  it("hides Add client, the edit sheet and the add hint when create and edit are blocked", async () => {
    mocks.perms = { "clients.create": false, "clients.edit": false };
    const user = userEvent.setup();
    render(<ClientsView />);
    expect(screen.queryByRole("link", { name: /Add client/ })).toBeNull();
    expect(screen.queryByText(/Add your first client/)).toBeNull();
    expect(screen.getByText(/Clients show here once the Owner or a manager adds them/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Fake edit" }));
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
  });

  it("keeps the edit sheet for edit alone but hides Add client", async () => {
    mocks.perms = { "clients.create": false };
    const user = userEvent.setup();
    render(<ClientsView />);
    expect(screen.queryByRole("link", { name: /Add client/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Fake edit" }));
    expect(screen.getByTestId("client-form-sheet")).toBeTruthy();
  });

  it("shows Add client without the edit sheet when only create is allowed", async () => {
    mocks.perms = { "clients.edit": false };
    const user = userEvent.setup();
    render(<ClientsView />);
    expect(screen.getAllByRole("link", { name: /Add client/ }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Fake edit" }));
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
  });

  it("sends Add client, in the header and the empty state, to the /clients/new wizard, never the sheet (T-2447)", async () => {
    const user = userEvent.setup();
    render(<ClientsView />);
    const links = screen.getAllByRole("link", { name: /Add client/ });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link.getAttribute("href")).toBe("/clients/new");
    // jsdom cannot navigate; the click must not open the edit sheet.
    const stay = (event: Event) => event.preventDefault();
    window.addEventListener("click", stay);
    try {
      await user.click(links[0]!);
    } finally {
      window.removeEventListener("click", stay);
    }
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
  });

  it("closes the edit sheet and opens the saved client after an edit save", async () => {
    const user = userEvent.setup();
    render(<ClientsView />);
    await user.click(screen.getByRole("button", { name: "Fake edit" }));
    await user.click(screen.getByRole("button", { name: "Fake save" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "c1" });
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
  });
});

describe("ClientsView fee column (T-2508)", () => {
  const client = {
    id: "c1", code: 1, name: "Deepa Textiles", industry: null, serviceType: "RECRUITMENT", contractEndsInDays: null, contractEndsFrom: null,
    primaryContact: null, locations: [], city: null, state: null, manager: { id: "m1", name: "Deepa" }, feeModel: "PER_JOINING", billingTerms: null, status: "ACTIVE", approvalStatus: "APPROVED",
  };

  it.each([
    ["TL", false],
    ["MANAGER", true],
    ["ACCOUNTS", true],
  ])("a %s sees the Fee column: %s", (role, seen) => {
    mocks.role = role;
    mocks.items = [client];
    render(<ClientsView />);
    expect(screen.queryByRole("columnheader", { name: "Fee" }) !== null).toBe(seen);
    expect(screen.getAllByRole("columnheader")).toHaveLength(screen.getAllByRole("cell").length);
  });
});

const field = (id: string, label: string, type: string, options: string[] = []) => ({ id, label, type, options, hint: null, entity: "CLIENT", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false });

describe("ClientsView custom field filter (T-2425)", () => {
  it("offers no custom field filter while the agency has none", async () => {
    const user = userEvent.setup();
    render(<ClientsView />);
    await user.click(screen.getByRole("button", { name: "Filters" }));
    expect(screen.queryByRole("combobox", { name: "Filter by custom field" })).toBeNull();
    expect(mocks.asked.customField).toBeUndefined();
  });

  it("asks the API for the field and value in the URL, counts them once and says none match", () => {
    mocks.fields = [field("f1", "Tier", "SELECT", ["Gold"])];
    mocks.url = "field=f1&fieldValue=Gold";
    render(<ClientsView />);
    expect(mocks.asked).toMatchObject({ customField: "f1", customValue: "Gold" });
    expect(screen.getByRole("button", { name: "Filters · 1" })).toBeTruthy();
    expect(screen.getByText("No clients match these filters")).toBeTruthy();
  });

  it("drops a field that is archived or hidden from the role instead of asking for it", () => {
    mocks.fields = [field("f1", "Tier", "SELECT", ["Gold"])];
    mocks.url = "field=gone&fieldValue=Gold";
    render(<ClientsView />);
    expect(mocks.asked.customField).toBeUndefined();
    expect(mocks.asked.customValue).toBeUndefined();
    expect(screen.getByText("No clients yet")).toBeTruthy();
  });

  it("clears the field and its value with the panel's Clear all", async () => {
    mocks.fields = [field("f1", "Tier", "SELECT", ["Gold"])];
    mocks.url = "field=f1&fieldValue=Gold";
    const user = userEvent.setup();
    render(<ClientsView />);
    await user.click(screen.getByRole("button", { name: "Filters · 1" }));
    expect(screen.getByRole("combobox", { name: "Tier value" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Clear all/ }));
    expect(mocks.setParams).toHaveBeenCalledWith(expect.objectContaining({ field: null, fieldValue: null, page: null }));
  });
});
