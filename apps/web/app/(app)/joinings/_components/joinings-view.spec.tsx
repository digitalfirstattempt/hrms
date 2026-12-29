// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { JoiningsView } from "./joinings-view";

const CLIENT = "3f2b8c1e-5d4a-4c6b-9e7f-1a2b3c4d5e6f";
const OTHER = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";

const mocks = vi.hoisted(() => ({
  role: "MANAGER" as Role,
  search: "",
  canClients: true,
  replace: vi.fn(),
  useJoinings: vi.fn(),
  useJoiningCounts: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/joinings",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => mocks.canClients }));
vi.mock("./queries", () => ({ useJoinings: mocks.useJoinings, useJoiningCounts: mocks.useJoiningCounts }));
vi.mock("./joining-sheet", () => ({ JoiningSheet: () => null }));
vi.mock("./joining-documents-sheet", () => ({ JoiningDocumentsSheet: () => null }));
vi.mock("./replacement-cases-table", () => ({ ReplacementCasesTable: () => <p>Cases</p> }));
vi.mock("@/components/patterns/lineup-remark-dialog", () => ({ LineupRemarkDialog: () => null }));
vi.mock("@/app/(app)/requirements/_components/client-filter", () => ({
  ClientFilter: ({ value, onChange }: { value: string | undefined; onChange: (v: string | undefined) => void }) => (
    <select aria-label="Filter by client" value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">All clients</option>
      <option value={CLIENT}>Deepa Textiles</option>
      <option value={OTHER}>Deepa Foods</option>
    </select>
  ),
}));

function show(search: string) {
  mocks.search = search;
  render(<JoiningsView />);
}
const picker = () => screen.queryByRole("combobox", { name: "Filter by client" }) as HTMLSelectElement | null;
/** The keys of the URL the page last went to. */
const went = () => Object.fromEntries(new URL(mocks.replace.mock.lastCall![0] as string, "http://x").searchParams);

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.canClients = true;
  mocks.useJoinings.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
  mocks.useJoiningCounts.mockReturnValue({ data: undefined, isError: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("JoiningsView client filter (T-2562)", () => {
  it("sends the client to the list (and its totals) and to the KPI cards, with the other filters", () => {
    show(`month=2026-11&status=ACTIVE&billed=unbilled&clientId=${CLIENT}`);
    expect(mocks.useJoinings).toHaveBeenLastCalledWith({ month: "2026-11", status: "ACTIVE", billed: false, clientId: CLIENT, page: 1, pageSize: 20 }, true);
    expect(mocks.useJoiningCounts).toHaveBeenLastCalledWith("2026-11", CLIENT, true);
    expect(picker()?.value).toBe(CLIENT);
    expect(screen.getByText(/Nothing matches for this client/)).toBeTruthy();
  });

  it("changing or clearing the client goes back to page 1 and keeps the other filters", () => {
    show(`view=joined&month=2026-11&billed=billed&page=3&clientId=${CLIENT}`);
    fireEvent.change(picker()!, { target: { value: OTHER } });
    expect(went()).toEqual({ view: "joined", month: "2026-11", billed: "billed", clientId: OTHER });
    fireEvent.change(picker()!, { target: { value: "" } });
    expect(went()).toEqual({ view: "joined", month: "2026-11", billed: "billed" });
  });

  it("tab changes and KPI links keep the client", async () => {
    show(`page=2&clientId=${CLIENT}`);
    await userEvent.setup().click(screen.getByRole("tab", { name: "Dropped" }));
    expect(went()).toEqual({ view: "dropped", clientId: CLIENT });
    const links = within(screen.getByRole("group", { name: "Joining numbers" })).getAllByRole("link");
    expect(links).toHaveLength(6);
    for (const link of links) expect(link.getAttribute("href")).toContain(`clientId=${CLIENT}`);
  });

  it("hides the control on Replacement cases", () => {
    show(`view=replacements&clientId=${CLIENT}`);
    expect(screen.getByText("Cases")).toBeTruthy();
    expect(picker()).toBeNull();
  });

  it("ignores a client that is not an id", () => {
    show("month=2026-11&clientId=abc");
    expect(mocks.useJoinings).toHaveBeenLastCalledWith({ month: "2026-11", page: 1, pageSize: 20 }, true);
    expect(mocks.useJoiningCounts).toHaveBeenLastCalledWith("2026-11", undefined, true);
  });

  it("gives a role that cannot read clients no control and no filter", () => {
    mocks.canClients = false;
    show(`month=2026-11&clientId=${CLIENT}`);
    expect(picker()).toBeNull();
    expect(mocks.useJoinings).toHaveBeenLastCalledWith({ month: "2026-11", page: 1, pageSize: 20 }, true);
    expect(mocks.useJoiningCounts).toHaveBeenLastCalledWith("2026-11", undefined, true);
  });

  it("reads nothing for a role that cannot open the page", () => {
    mocks.role = "RECRUITER";
    show(`clientId=${CLIENT}`);
    expect(picker()).toBeNull();
    for (const [, enabled] of mocks.useJoinings.mock.calls) expect(enabled).toBe(false);
    for (const [, , enabled] of mocks.useJoiningCounts.mock.calls) expect(enabled).toBe(false);
  });
});
