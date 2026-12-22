// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientsView } from "./clients-view";

const mocks = vi.hoisted(() => ({ role: "MANAGER", perms: {} as Record<string, boolean>, items: [] as unknown[], setParams: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => mocks.perms[`${m}.${a}`] ?? true }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("./queries", () => ({
  useClients: () => ({ data: { items: mocks.items, page: 1, pageSize: 20, total: mocks.items.length }, isPending: false, error: null, isFetching: false }),
  useManagerOptions: () => ({ data: undefined }),
  useOnboardingOwnerOptions: () => ({ data: undefined }),
}));
vi.mock("./client-detail-sheet", () => ({ ClientDetailSheet: () => null }));
vi.mock("./open-escalations", () => ({ OpenEscalations: () => null }));
vi.mock("./client-form-sheet", () => ({
  ClientFormSheet: ({ client, open, onSaved }: { client: { name: string } | null; open: boolean; onSaved: (saved: unknown) => void }) => (
    <div data-testid="client-form-sheet">
      {open ? `open:${client ? client.name : "new"}` : "closed"}
      <button type="button" onClick={() => onSaved({ id: "c1", name: "Deepa Textiles" })}>
        Fake save
      </button>
    </div>
  ),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.perms = {};
  mocks.items = [];
  mocks.setParams.mockReset();
});
afterEach(cleanup);

describe("ClientsView permissions", () => {
  it("shows Add client and the form sheet when create and edit are allowed", () => {
    render(<ClientsView />);
    expect(screen.getAllByRole("link", { name: /Add client/ }).length).toBeGreaterThan(0);
    expect(screen.getByTestId("client-form-sheet")).toBeTruthy();
    expect(screen.getByText(/Add your first client/)).toBeTruthy();
  });

  it("hides Add client, the form sheet and the add hint when create and edit are blocked", () => {
    mocks.perms = { "clients.create": false, "clients.edit": false };
    render(<ClientsView />);
    expect(screen.queryByRole("link", { name: /Add client/ })).toBeNull();
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
    expect(screen.queryByText(/Add your first client/)).toBeNull();
    expect(screen.getByText(/Clients show here once the Owner or a manager adds them/)).toBeTruthy();
  });

  it("keeps the form sheet for edit alone but hides Add client", () => {
    mocks.perms = { "clients.create": false };
    render(<ClientsView />);
    expect(screen.queryByRole("link", { name: /Add client/ })).toBeNull();
    expect(screen.getByTestId("client-form-sheet")).toBeTruthy();
  });

  it("shows Add client without the edit sheet when only create is allowed", () => {
    mocks.perms = { "clients.edit": false };
    render(<ClientsView />);
    expect(screen.getAllByRole("link", { name: /Add client/ }).length).toBeGreaterThan(0);
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
  });

  it("sends Add client, in the header and the empty state, to the /clients/new wizard, never the sheet (T-2447)", async () => {
    const user = userEvent.setup();
    render(<ClientsView />);
    const links = screen.getAllByRole("link", { name: /Add client/ });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link.getAttribute("href")).toBe("/clients/new");
    // jsdom cannot navigate; the click must not open the sheet in add mode.
    const stay = (event: Event) => event.preventDefault();
    window.addEventListener("click", stay);
    try {
      await user.click(links[0]!);
    } finally {
      window.removeEventListener("click", stay);
    }
    expect(screen.getByTestId("client-form-sheet").textContent).toContain("closed");
  });

  it("closes the edit sheet and opens the saved client after an edit save", async () => {
    const user = userEvent.setup();
    render(<ClientsView />);
    await user.click(screen.getByRole("button", { name: "Fake save" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ open: "c1" });
    expect(screen.getByTestId("client-form-sheet").textContent).toContain("closed");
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
