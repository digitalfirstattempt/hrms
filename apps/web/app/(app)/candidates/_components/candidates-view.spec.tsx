// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidatesView } from "./candidates-view";
import type { Candidate } from "./queries";

const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  bulk: vi.fn(),
  query: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), page: 1, setParams: vi.fn() }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));
vi.mock("@/lib/quick-action", () => ({ useCreatePageFromUrl: vi.fn() }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: [] } }) }));
vi.mock("./queries", () => ({ useCandidates: () => mocks.query }));
vi.mock("./view-switch", () => ({ ViewSwitch: () => null }));
vi.mock("@/components/patterns/filters-popover", async (original) => ({
  ...(await original<typeof import("@/components/patterns/filters-popover")>()),
  FiltersPopover: () => null,
}));
vi.mock("./candidate-detail-sheet", () => ({ CandidateDetailSheet: () => null }));
vi.mock("./candidate-form-sheet", () => ({ CandidateFormSheet: () => null }));
vi.mock("./candidate-import-sheet", () => ({ CandidateImportSheet: () => null }));
vi.mock("./custom-field-filter", () => ({ CustomFieldFilter: () => null, customFieldQuery: () => ({}) }));
vi.mock("./location-filter", () => ({ LocationFilter: () => null }));
vi.mock("./owner-filter", () => ({ OwnerFilter: () => null }));
vi.mock("./vendor-filter", () => ({ VendorFilter: () => null }));
vi.mock("./mark-interested-action", () => ({ MarkInterestedAction: () => null }));
vi.mock("@/app/(app)/requirements/_components/client-filter", () => ({ ClientFilter: () => null }));
vi.mock("./candidate-bulk-reassign", () => ({
  CandidateBulkReassign: (props: { candidates: readonly Candidate[] | null }) => {
    mocks.bulk(props);
    return <div data-testid="bulk">{props.candidates ? props.candidates.map((c) => c.id).join(",") : "closed"}</div>;
  },
}));

const candidate = (id: string, name: string) =>
  ({
    id,
    code: 1,
    name,
    phone: "9000000000",
    currentCompany: null,
    experienceMonths: null,
    currentCtcPaise: null,
    expectedCtcPaise: null,
    noticePeriodDays: null,
    currentLocation: null,
    owner: { id: "rec", name: "Deepa Recruiter" },
    createdAt: "2026-12-01T06:30:00.000Z",
    archivedAt: null,
    vendor: null,
    vendorSeat: null,
  }) as unknown as Candidate;

const ROWS = [candidate("c1", "Deepa One"), candidate("c2", "Deepa Two")];

function setup(role: Role) {
  mocks.role = role;
  mocks.query = { data: { items: ROWS, total: 2, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false };
  render(<CandidatesView />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  mocks.bulk.mockReset();
});
afterEach(cleanup);

describe("Bulk reassign on the candidates list (T-2446b)", () => {
  it.each<Role>(["TL", "RECRUITER", "ACCOUNTS"])("shows a %s no checkboxes and no reassign dialog", (role) => {
    setup(role);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Reassign/ })).toBeNull();
    expect(screen.queryByTestId("bulk")).toBeNull();
  });

  it.each<Role>(["BOSS", "MANAGER"])("lets a %s tick rows and open Reassign with them", async (role) => {
    const user = setup(role);
    expect(screen.getByRole("checkbox", { name: "Select all candidates on this page" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reassign/ })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa Two" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Reassign/ }));
    expect(screen.getByTestId("bulk").textContent).toBe("c2");
  });

  it("ticks and unticks the whole page from the header, and Clear empties the selection", async () => {
    const user = setup("BOSS");
    const all = screen.getByRole("checkbox", { name: "Select all candidates on this page" });
    await user.click(all);
    expect(screen.getByText("2 selected")).toBeTruthy();
    await user.click(all);
    expect(screen.queryByText(/selected$/)).toBeNull();
    await user.click(all);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it("drops the reassigned rows from the selection", async () => {
    const user = setup("MANAGER");
    await user.click(screen.getByRole("checkbox", { name: "Select all candidates on this page" }));
    const { onReassigned } = mocks.bulk.mock.calls.at(-1)?.[0] as { onReassigned: (done: readonly Candidate[]) => void };
    act(() => onReassigned([ROWS[0]]));
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select Deepa One" }) as HTMLInputElement).checked).toBe(false);
  });
});
