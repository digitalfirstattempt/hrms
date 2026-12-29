// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySubmissions } from "./my-submissions";

const mocks = vi.hoisted(() => ({ open: null as string | null, setParams: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/list-params", () => ({
  useListParams: () => ({ searchParams: new URLSearchParams(mocks.open ? { open: mocks.open } : {}), page: 1, setParams: mocks.setParams }),
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("./put-forward-dialog", () => ({ PutForwardDialog: () => null }));
// The sheet has its own spec: here only which candidate the list hands it.
vi.mock("./submission-timeline-sheet", () => ({
  SubmissionTimelineSheet: ({ submission, onOpenChange }: { submission: { name: string } | null; onOpenChange: (open: boolean) => void }) => (
    <div>
      <p data-testid="sheet">{submission ? submission.name : "closed"}</p>
      <button type="button" onClick={() => onOpenChange(false)}>
        close sheet
      </button>
    </div>
  ),
}));

const row = (id: string, name: string, stage: string | null, status: string | null = null, joiningDate: string | null = null, callStatus: string | null = null) => ({
  callStatus,
  id,
  name,
  phone: "9876543210",
  email: null,
  currentLocation: "Pune",
  experienceMonths: 12,
  currentCtcPaise: 24_000_000,
  expectedCtcPaise: null,
  noticePeriodDays: 30,
  education: id === "c1" ? "B.Com" : null,
  sector: id === "c1" ? " " : null,
  currentCompany: id === "c1" ? "Deepa Foods" : null,
  resume: { fileName: "cv.pdf" },
  status,
  statusLabel: status ? "Selected" : null,
  stage,
  stageLabel: stage === "INTERESTED" ? "Interested" : stage ? "Selected" : null,
  rejection: null,
  remark: null,
  submittedAt: "2026-11-01T06:00:00.000Z",
  joiningDate,
  payout: null,
});

vi.mock("./queries", () => ({
  useSubmissions: () => ({
    data: {
      items: [row("c1", "Deepa", "SELECTED", "SELECTED"), row("c2", "Deepa K", null, null, null, "INTERESTED"), row("c3", "Deepa J", "JOINED", "JOINING", "2026-12-31", "CONTACTED"), row("c4", "Deepa M", "INTERESTED", null, null, "NOT_INTERESTED")],
      total: 4,
      page: 1,
      pageSize: 20,
      counts: { total: 4, selected: 2, joined: 1 },
    },
    isPending: false,
    error: null,
    isFetching: false,
  }),
  useUploadResume: () => ({ mutate: vi.fn(), isPending: false }),
}));

beforeEach(() => {
  mocks.open = null;
  mocks.setParams.mockReset();
});
afterEach(cleanup);

describe("MySubmissions status timeline (T-2375, spec V7)", () => {
  it("opens a row's timeline through the URL, for a candidate in the pipeline and one not put forward yet", () => {
    render(<MySubmissions />);
    fireEvent.click(screen.getByRole("button", { name: "View the status timeline of Deepa" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ open: "c1" });
    fireEvent.click(screen.getByRole("button", { name: "View the status timeline of Deepa K" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ open: "c2" });
    expect(screen.getByTestId("sheet").textContent).toBe("closed");
  });

  it("shows the candidate named by ?open", () => {
    mocks.open = "c2";
    render(<MySubmissions />);
    expect(screen.getByTestId("sheet").textContent).toBe("Deepa K");
  });

  it("opens nothing for an id that is not on the page shown", () => {
    mocks.open = "someone-else";
    render(<MySubmissions />);
    expect(screen.getByTestId("sheet").textContent).toBe("closed");
  });

  it("drops ?open when the sheet closes", () => {
    mocks.open = "c1";
    render(<MySubmissions />);
    fireEvent.click(screen.getByRole("button", { name: "close sheet" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ open: null });
  });

  it("keeps the status pill and offers no way to change a status or see an inline history", () => {
    render(<MySubmissions />);
    expect(screen.getAllByText("Selected").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Status history/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /schedule|move|change status/i })).toBeNull();
    // A candidate not put forward keeps its one action.
    expect(screen.getByRole("button", { name: "Put forward" })).toBeTruthy();
  });

  it("labels a candidate in no pipeline Not put forward beside its Put forward button, never Submitted (T-2396)", () => {
    render(<MySubmissions />);
    const cell = screen.getByRole("button", { name: "Put forward" }).closest("td");
    expect(cell?.textContent).toContain("Not put forward");
    expect(cell?.textContent).not.toContain("Submitted");
    expect(screen.getByRole("columnheader", { name: "Submitted" })).toBeTruthy();
  });
});

describe("MySubmissions DOJ column (T-2468)", () => {
  const doj = (name: string) => {
    const cells = screen.getByText(name, { selector: "span" }).closest("tr")!.querySelectorAll("td");
    return cells[5]!.textContent;
  };

  it("has a DOJ column after Status", () => {
    render(<MySubmissions />);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers.slice(3, 6)).toEqual(["Call status", "Status", "DOJ"]);
  });

  it("shows the joining day once Joined and a dash before", () => {
    render(<MySubmissions />);
    expect(doj("Deepa J")).toBe("31 Dec 2026");
    expect(doj("Deepa")).toBe("—");
    expect(doj("Deepa K")).toBe("—");
  });
});

describe("MySubmissions call status column (T-2528, D-22523)", () => {
  const cellOf = (name: string, index: number) => screen.getByText(name, { selector: "span" }).closest("tr")!.querySelectorAll("td")[index]!.textContent;

  it("shows the logged status, Not called before a call, and the latest call of a candidate not put forward (T-2561)", () => {
    render(<MySubmissions />);
    expect(cellOf("Deepa J", 3)).toBe("Connected");
    expect(cellOf("Deepa", 3)).toBe("Not called");
    expect(cellOf("Deepa K", 3)).toBe("Interested");
  });

  it("never says Interested and Not interested on one row: the first stage reads Submitted", () => {
    render(<MySubmissions />);
    expect(cellOf("Deepa M", 3)).toBe("Not interested");
    expect(cellOf("Deepa M", 4)).toContain("Submitted");
    expect(cellOf("Deepa M", 4)).not.toContain("Interested");
  });
});

describe("MySubmissions profile (T-2561)", () => {
  const profileOf = (name: string) => screen.getByText(name, { selector: "span" }).closest("tr")!.querySelectorAll("td")[1]!;

  it("adds qualification, industry and current company under the profile, only the ones filled in", () => {
    render(<MySubmissions />);
    expect(profileOf("Deepa").textContent).toContain("B.Com · Deepa Foods");
    expect(profileOf("Deepa").children).toHaveLength(3);
    expect(profileOf("Deepa K").children).toHaveLength(2);
    // No column was added.
    expect(screen.getAllByRole("columnheader")).toHaveLength(8);
  });
});
