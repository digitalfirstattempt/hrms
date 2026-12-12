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
  bulkOutcome: vi.fn(),
  params: vi.fn(),
  search: "",
  query: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(mocks.search), page: 1, setParams: vi.fn() }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));
vi.mock("@/lib/quick-action", () => ({ useCreatePageFromUrl: vi.fn() }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: [] } }) }));
vi.mock("./queries", () => ({
  useCandidates: (params: unknown) => {
    mocks.params(params);
    return mocks.query;
  },
}));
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
vi.mock("./log-call-action", () => ({ LogCallAction: ({ candidate }: { candidate: Candidate }) => <span data-testid="log-call">{candidate.id}</span> }));
vi.mock("./candidate-bulk-outcome", () => ({
  CandidateBulkOutcome: (props: { candidates: readonly Candidate[] | null }) => {
    mocks.bulkOutcome(props);
    return <div data-testid="bulk-outcome">{props.candidates ? props.candidates.map((c) => c.id).join(",") : "closed"}</div>;
  },
}));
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
  mocks.bulkOutcome.mockReset();
  mocks.params.mockReset();
  mocks.search = "";
});
afterEach(cleanup);

describe("Bulk reassign on the candidates list (T-2446b)", () => {
  it.each<Role>(["TL", "RECRUITER"])("lets a %s tick rows for Log outcome but never Reassign (T-2458)", async (role) => {
    const user = setup(role);
    expect(screen.queryByTestId("bulk")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select Deepa One" }));
    expect(screen.queryByRole("button", { name: /Reassign/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Log outcome/ })).toBeTruthy();
  });

  it("shows Accounts no checkboxes and neither dialog", () => {
    setup("ACCOUNTS");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByTestId("bulk")).toBeNull();
    expect(screen.queryByTestId("bulk-outcome")).toBeNull();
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

describe("Last outcome, Log call and Log outcome on the candidates list (T-2458)", () => {
  it("shows the newest contact as a badge with its date, and Not contacted without one", () => {
    mocks.role = "RECRUITER";
    mocks.query = {
      data: {
        items: [{ ...ROWS[0], lastContact: { outcome: "CALL_BACK_LATER", createdAt: "2026-12-01T19:00:00.000Z" } }, { ...ROWS[1], lastContact: null }],
        total: 2,
        page: 1,
        pageSize: 20,
      },
      isPending: false,
      error: null,
      isFetching: false,
    };
    render(<CandidatesView />);
    expect(screen.getByRole("columnheader", { name: "Last outcome" })).toBeTruthy();
    expect(screen.getByText("Call back later")).toBeTruthy();
    // 19:00 UTC is 2 Dec in India.
    expect(screen.getByText(/2 Dec/)).toBeTruthy();
    expect(screen.getByText("Not contacted")).toBeTruthy();
  });

  it("puts Log call on every row", () => {
    setup("TL");
    expect(screen.getAllByTestId("log-call").map((e) => e.textContent)).toEqual(["c1", "c2"]);
  });

  it("asks the API for the last outcome in the URL, and ignores an unknown one", () => {
    mocks.search = "outcome=NO_RESPONSE";
    setup("RECRUITER");
    expect(mocks.params).toHaveBeenLastCalledWith(expect.objectContaining({ lastOutcome: "NO_RESPONSE" }));
    cleanup();
    mocks.search = "outcome=MAYBE";
    setup("RECRUITER");
    expect(mocks.params).toHaveBeenLastCalledWith(expect.objectContaining({ lastOutcome: undefined }));
  });

  it("offers the last outcome filter with every shared outcome", () => {
    setup("BOSS");
    expect(screen.getByRole("combobox", { name: "Filter by last outcome" })).toBeTruthy();
  });

  it("opens Log outcome with the ticked rows and drops the logged ones from the selection", async () => {
    const user = setup("MANAGER");
    await user.click(screen.getByRole("checkbox", { name: "Select all candidates on this page" }));
    await user.click(screen.getByRole("button", { name: /Log outcome/ }));
    expect(screen.getByTestId("bulk-outcome").textContent).toBe("c1,c2");
    const { onLogged } = mocks.bulkOutcome.mock.calls.at(-1)?.[0] as { onLogged: (done: readonly Candidate[]) => void };
    act(() => onLogged([ROWS[1]]));
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Select Deepa Two" }) as HTMLInputElement).checked).toBe(false);
  });
});
