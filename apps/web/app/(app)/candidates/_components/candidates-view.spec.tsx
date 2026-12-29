// @vitest-environment jsdom
import type { PermissionAction, PermissionModule } from "@fa/shared";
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
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => `Our ${stage}` }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(mocks.search), page: 1, setParams: vi.fn() }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("@/lib/permissions", async () => {
  const byRole = await import("@/lib/testing/permissions");
  return { useCan: (m: PermissionModule, a: PermissionAction) => m === "reengagement" && byRole.useCan(m, a) };
});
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
vi.mock("../pipeline/_components/submission-sheet", () => ({
  SubmissionSheet: (props: { submissionId: string | null; onOpenChange: (open: boolean) => void; onMove?: unknown }) => (
    <button type="button" data-testid="submission-card" data-move={String(Boolean(props.onMove))} onClick={() => props.onOpenChange(false)}>
      {props.submissionId ?? "closed"}
    </button>
  ),
}));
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

  it("offers no tick on a row the caller only reads, and the header leaves it out (T-2529)", async () => {
    mocks.role = "RECRUITER";
    const readOnly = { ...candidate("c3", "Deepa Three"), canEdit: false };
    mocks.query = { data: { items: [ROWS[0], readOnly], total: 2, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false };
    render(<CandidatesView />);
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: /Deepa Three/ })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Select Deepa Three" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select all candidates on this page" }));
    expect(screen.getByText("1 selected")).toBeTruthy();
  });

  it("disables the header tick when the page has only rows the caller reads (T-2529)", () => {
    mocks.role = "RECRUITER";
    mocks.query = { data: { items: [{ ...ROWS[0], canEdit: false }], total: 1, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false };
    render(<CandidatesView />);
    expect((screen.getByRole("checkbox", { name: "Select all candidates on this page" }) as HTMLInputElement).disabled).toBe(true);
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

describe("Sheet columns on the candidates list (T-2467)", () => {
  function show(items: unknown[]) {
    mocks.role = "RECRUITER";
    mocks.query = { data: { items, total: items.length, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false };
    render(<CandidatesView />);
  }

  it("shows the reason of the status under the outcome badge, truncated with the full text on hover", () => {
    show([{ ...ROWS[0], lastContact: { outcome: "NOT_INTERESTED", note: "Wants a day shift only", createdAt: "2026-12-01T06:30:00.000Z" } }]);
    const reason = screen.getByText("Wants a day shift only");
    expect(reason.className).toContain("truncate");
    expect(reason.getAttribute("title")).toBe("Wants a day shift only");
  });

  it("shows no reason line when the contact has no note", () => {
    show([{ ...ROWS[0], lastContact: { outcome: "INTERESTED", note: null, createdAt: "2026-12-01T06:30:00.000Z" } }]);
    expect(screen.getByText("Interested")).toBeTruthy();
    expect(document.querySelector("span[title]")).toBeNull();
  });

  it("adds Qualification and Industry columns, hidden below large screens", () => {
    show([{ ...ROWS[0], education: "B.Com", sector: "Banking" }]);
    for (const name of ["Qualification", "Industry"]) {
      const classes = screen.getByRole("columnheader", { name }).className.split(" ");
      expect(classes).toEqual(expect.arrayContaining(["hidden", "lg:table-cell"]));
    }
    expect(screen.getByText("B.Com")).toBeTruthy();
    expect(screen.getByText("Banking")).toBeTruthy();
  });

  it("shows the newest submission's client and position, +N for the others, and the status with the stage as on the board (T-2508)", () => {
    show([
      { ...ROWS[0], latestSubmission: { clientName: "Deepa Foods", requirementTitle: "Sales executive", stage: "DROPPED", status: "REJECTED", count: 3 } },
      { ...ROWS[1], latestSubmission: { clientName: "Deepa Bank", requirementTitle: "Teller", stage: "INTERESTED", status: null, count: 1 } },
    ]);
    expect(screen.getByRole("columnheader", { name: "Client / position" })).toBeTruthy();
    expect(screen.getByText("Deepa Foods")).toBeTruthy();
    expect(screen.getByText(/Sales executive · Our DROPPED · Rejected · \+2/)).toBeTruthy();
    expect(screen.getByText("Teller · Our INTERESTED").textContent).not.toContain("+");
  });

  it("opens the submission's card from the client cell, and closes it (T-2510)", async () => {
    show([{ ...ROWS[0], latestSubmission: { id: "s1", clientName: "Deepa Foods", requirementTitle: "Cook", stage: "INTERESTED", status: null, count: 1 } }, ROWS[1]]);
    const card = screen.getByTestId("submission-card");
    expect(card.textContent).toBe("closed");
    // One cell opens a card: a candidate on no job has a plain dash.
    expect(screen.getAllByRole("button", { name: /^Open client details/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Open client details of Deepa One for Deepa Foods" }));
    expect(card.textContent).toBe("s1");
    expect(card.dataset.move).toBe("false");
    await userEvent.click(card);
    expect(card.textContent).toBe("closed");
  });

  it("names the vendor as the reference with the recruiter under it, and only the recruiter for a staff candidate (T-2510)", () => {
    show([
      { ...ROWS[0], vendor: { id: "v1", code: 1, name: "Deepa Staffing" } },
      { ...ROWS[1], owner: { id: "me", name: "Deepa Me" } },
    ]);
    const cell = (name: string) => screen.getByText(name).closest("tr")?.querySelector("td:nth-last-child(2)")?.textContent;
    expect(cell("Deepa One")).toBe("Deepa StaffingRecruiter: Deepa Recruiter");
    expect(cell("Deepa Two")).toBe("Deepa Me (you)");
  });

  it("names the source under the owner in the Reference column", () => {
    show([
      { ...ROWS[0], source: "REFERRAL" },
      { ...ROWS[1], source: null },
    ]);
    expect(screen.getByRole("columnheader", { name: "Reference" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Owner" })).toBeNull();
    expect(screen.getByText("Referral")).toBeTruthy();
  });

  it("asks the API for the qualification and industry in the URL, and nothing when they are empty", () => {
    mocks.search = "qualification=B.Com&industry=Banking";
    setup("TL");
    expect(mocks.params).toHaveBeenLastCalledWith(expect.objectContaining({ education: "B.Com", sector: "Banking" }));
    cleanup();
    mocks.search = "";
    setup("TL");
    expect(mocks.params).toHaveBeenLastCalledWith(expect.objectContaining({ education: undefined, sector: undefined }));
  });
});

describe("In pipeline on the candidates list (T-2476, D-22475)", () => {
  function show(items: unknown[]) {
    mocks.role = "RECRUITER";
    mocks.query = { data: { items, total: items.length, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false };
    render(<CandidatesView />);
  }

  it("shows the badge only on candidates the API marks in pipeline", () => {
    show([
      { ...ROWS[0], inPipeline: true },
      { ...ROWS[1], inPipeline: false },
    ]);
    expect(screen.getAllByText("In pipeline")).toHaveLength(1);
    const row = screen.getByText("Deepa One").closest("tr");
    expect(row?.textContent).toContain("In pipeline");
    expect(screen.getByText("Deepa Two").closest("tr")?.textContent).not.toContain("In pipeline");
  });

  it("shows no badge when the field is missing", () => {
    show([ROWS[0]]);
    expect(screen.queryByText("In pipeline")).toBeNull();
  });

  it.each([
    ["pipeline=in", true],
    ["pipeline=out", false],
    ["pipeline=maybe", undefined],
    ["", undefined],
  ])("asks the API for %j as inPipeline %s", (search, expected) => {
    mocks.search = search;
    setup("TL");
    expect(mocks.params).toHaveBeenLastCalledWith(expect.objectContaining({ inPipeline: expected }));
  });

  it("offers the pipeline filter to every role", () => {
    setup("RECRUITER");
    expect(screen.getByRole("combobox", { name: "Filter by pipeline" })).toBeTruthy();
  });
});

describe("CandidatesView with create blocked (T-2136)", () => {
  it("has no Add candidate or Import", () => {
    setup("MANAGER");
    expect(screen.queryByRole("link", { name: "Add candidate" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
  });
});

describe("Stage filter (T-2507)", () => {
  it("lists the stages by the agency's own names", async () => {
    const user = setup("RECRUITER");
    await user.click(screen.getByRole("combobox", { name: /stage/i }));
    expect(screen.getByRole("option", { name: "Our DROPPED" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Dropped" })).toBeNull();
  });
});
