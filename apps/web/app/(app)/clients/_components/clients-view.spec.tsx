// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientsView } from "./clients-view";

const mocks = vi.hoisted(() => ({ perms: {} as Record<string, boolean>, items: [] as unknown[] }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "MANAGER" }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (m: string, a: string) => mocks.perms[`${m}.${a}`] ?? true }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), page: 1, setParams: vi.fn() }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("./queries", () => ({
  useClients: () => ({ data: { items: mocks.items, page: 1, pageSize: 20, total: mocks.items.length }, isPending: false, error: null, isFetching: false }),
  useManagerOptions: () => ({ data: undefined }),
  useOnboardingOwnerOptions: () => ({ data: undefined }),
}));
vi.mock("./clients-view-switch", () => ({ ClientsViewSwitch: () => null }));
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
  mocks.perms = {};
  mocks.items = [];
});
afterEach(cleanup);

describe("ClientsView permissions", () => {
  it("shows Add client and the form sheet when create and edit are allowed", () => {
    render(<ClientsView />);
    expect(screen.getAllByRole("button", { name: /Add client/ }).length).toBeGreaterThan(0);
    expect(screen.getByTestId("client-form-sheet")).toBeTruthy();
    expect(screen.getByText(/Add your first client/)).toBeTruthy();
  });

  it("hides Add client, the form sheet and the add hint when create and edit are blocked", () => {
    mocks.perms = { "clients.create": false, "clients.edit": false };
    render(<ClientsView />);
    expect(screen.queryByRole("button", { name: /Add client/ })).toBeNull();
    expect(screen.queryByTestId("client-form-sheet")).toBeNull();
    expect(screen.queryByText(/Add your first client/)).toBeNull();
    expect(screen.getByText(/Clients show here once the Owner or a manager adds them/)).toBeTruthy();
  });

  it("keeps the form sheet for edit alone but hides Add client", () => {
    mocks.perms = { "clients.create": false };
    render(<ClientsView />);
    expect(screen.queryByRole("button", { name: /Add client/ })).toBeNull();
    expect(screen.getByTestId("client-form-sheet")).toBeTruthy();
  });

  it("keeps the sheet open on the new client after its first save (T-2347)", async () => {
    const user = userEvent.setup();
    render(<ClientsView />);
    await user.click(screen.getAllByRole("button", { name: /Add client/ })[0]!);
    expect(screen.getByTestId("client-form-sheet").textContent).toContain("open:new");
    await user.click(screen.getByRole("button", { name: "Fake save" }));
    expect(screen.getByTestId("client-form-sheet").textContent).toContain("open:Deepa Textiles");
  });
});
