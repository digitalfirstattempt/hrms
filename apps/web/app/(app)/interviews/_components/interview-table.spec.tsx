// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InterviewTable } from "./interview-table";
import type { Interview } from "./queries";

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: "TL" }) }));
const form = vi.hoisted(() => ({ useSubmission: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/app/(app)/candidates/pipeline/_components/queries", () => ({
  useSubmission: form.useSubmission,
  useClientFormBasics: () => ({ data: undefined, error: null, refetch: vi.fn() }),
  useUpdateClientAnswers: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
}));
vi.mock("./queries", () => ({ useUpdateInterview: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }) }));

beforeEach(installDomPolyfills);
afterEach(cleanup);

const interview = (over: Partial<Interview> = {}): Interview =>
  ({
    id: "i1",
    round: 2,
    scheduledAt: "2026-11-27T05:30:00Z",
    timeSet: true,
    status: "SCHEDULED",
    location: null,
    mode: null,
    interviewerName: null,
    notes: null,
    rescheduleCount: 0,
    originalScheduledAt: "2026-11-27T05:30:00Z",
    originalTimeSet: true,
    rescheduleSide: null,
    result: null,
    pending: false,
    submission: {
      id: "s1",
      stage: "INTERVIEW_SCHEDULED",
      candidate: { id: "c1", code: 7, name: "Deepa Rao", currentCompany: null, phone: "9876543210", currentLocation: "Pune", vendor: null },
      requirement: { id: "r1", code: 3, title: "Driver", client: { id: "k1", name: "Deepa Logistics" } },
      owner: { id: "u2", name: "Deepa Recruiter" },
      postInterviewStatus: null,
      postInterviewNote: null,
    },
    lastNote: null,
    createdBy: { id: "u1", name: "Deepa" },
    createdAt: "2026-11-20T10:00:00Z",
    ...over,
  }) as unknown as Interview;

function show(items: Interview[], handlers: { onEdit?: (i: Interview) => void; onPage?: (p: number) => void } = {}, total = items.length) {
  return render(
    <TooltipProvider>
      <InterviewTable
        data={{ items, total, page: 1, pageSize: 20 }}
        isFetching={false}
        onPage={handlers.onPage ?? (() => undefined)}
        onEdit={handlers.onEdit ?? (() => undefined)}
      />
    </TooltipProvider>,
  );
}

describe("InterviewTable", () => {
  it("puts the candidate first as an entity cell: initials, linked name and code", () => {
    show([interview()]);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers.slice(0, 9)).toEqual(["Candidate", "Number", "Location", "Client / Opening", "When", "Round", "Status", "Reference", "Stage"]);
    expect(screen.getByText("DR")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Deepa Rao" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c1");
    expect(screen.getByText("CAND-0007")).toBeTruthy();
  });

  it("shows the client over the opening as two lines", () => {
    show([interview()]);
    const cell = screen.getAllByRole("cell")[3]!;
    expect(within(cell).getByText("Deepa Logistics")).toBeTruthy();
    expect(within(cell).getByText("Driver")).toBeTruthy();
  });

  it("opens the round from the Edit icon, named after the row", async () => {
    const onEdit = vi.fn();
    const row = interview();
    show([row], { onEdit });
    await userEvent.click(screen.getByRole("button", { name: "Edit round 2 for Deepa Rao" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(row);
  });

  it("puts a quick edit trigger on every row, named after the round and the candidate, in the Status cell", () => {
    show([interview(), interview({ id: "i2", round: 3 })]);
    const first = screen.getByRole("button", { name: "Quick edit round 2 for Deepa Rao" });
    expect(screen.getByRole("button", { name: "Quick edit round 3 for Deepa Rao" })).toBeTruthy();
    const statusCell = screen.getAllByRole("row")[1]!.querySelectorAll("td")[6]!;
    expect(statusCell.contains(first)).toBe(true);
  });

  it("opens the quick edit without opening the Edit sheet, and Edit still opens the round", async () => {
    const onEdit = vi.fn();
    show([interview()], { onEdit });
    await userEvent.click(screen.getByRole("button", { name: "Quick edit round 2 for Deepa Rao" }));
    expect(screen.getByRole("combobox", { name: "Status" })).toBeTruthy();
    expect(onEdit).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Edit round 2 for Deepa Rao" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("has no view or archive action", () => {
    show([interview()]);
    expect(screen.queryByRole("link", { name: /^View / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archive / })).toBeNull();
  });

  it("shows the mode, the result and the earlier time only when they are set", () => {
    show([interview()]);
    expect(screen.queryByText(/^Was /)).toBeNull();
    expect(screen.queryByText("Video")).toBeNull();
    cleanup();
    show([
      interview({
        mode: "VIDEO",
        result: "SELECTED",
        status: "COMPLETED",
        rescheduleCount: 1,
        rescheduleSide: "CLIENT",
        originalScheduledAt: "2026-11-25T05:30:00Z",
      }),
    ]);
    expect(screen.getByText("Video")).toBeTruthy();
    expect(screen.getByText("Selected")).toBeTruthy();
    expect(screen.getByText(/^Was .*25 Nov.* · Client rescheduled$/)).toBeTruthy();
  });

  it("omits the side when a moved round has none", () => {
    show([interview({ rescheduleCount: 2, originalScheduledAt: "2026-11-25T05:30:00Z" })]);
    expect(screen.getByText(/^Was /).textContent).not.toContain("·");
  });

  it("says when a day-only round has no time", () => {
    show([interview({ timeSet: false })]);
    expect(screen.getByText(/time not set/)).toBeTruthy();
  });

  it("renders one row per interview and marks the table busy while fetching", () => {
    const { container } = render(
      <TooltipProvider>
        <InterviewTable
          data={{ items: [interview(), interview({ id: "i2", round: 3 })], total: 2, page: 1, pageSize: 20 }}
          isFetching
          onPage={() => undefined}
          onEdit={() => undefined}
        />
      </TooltipProvider>,
    );
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(container.querySelector("table")?.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("button", { name: "Edit round 3 for Deepa Rao" })).toBeTruthy();
  });

  describe("Excel INTERVIEWS columns (T-2468)", () => {
    const cells = () => screen.getAllByRole("row")[1]!.querySelectorAll("td");
    const withCandidate = (over: object, owner = { id: "u2", name: "Deepa Recruiter" }) => {
      const base = interview();
      return interview({ submission: { ...base.submission, candidate: { ...base.submission.candidate, ...over }, owner } });
    };

    it("shows the number in mono, hidden below md, and the location", () => {
      show([interview()]);
      const number = cells()[1]!;
      expect(number.textContent).toBe("9876543210");
      expect(number.className).toContain("font-mono");
      expect(number.className).toContain("hidden");
      expect(number.className).toContain("md:table-cell");
      expect(cells()[2]!.textContent).toBe("Pune");
    });

    it("shows a dash for a candidate with no location", () => {
      show([withCandidate({ currentLocation: null })]);
      expect(cells()[2]!.textContent).toBe("—");
    });

    it("references the vendor that sent the candidate, else the recruiter who owns the card", () => {
      show([withCandidate({ vendor: { id: "v1", code: 4, name: "Deepa Staffing" } })]);
      expect(cells()[7]!.textContent).toBe("Deepa Staffing");
      cleanup();
      show([interview()]);
      expect(cells()[7]!.textContent).toBe("Deepa Recruiter");
    });

    it("shows the reason under the status badge only when the latest change has one", () => {
      show([interview()]);
      expect(cells()[6]!.querySelector("[title]")).toBeNull();
      cleanup();
      show([interview({ status: "NO_SHOW", lastNote: "Phone switched off" })]);
      const reason = within(cells()[6]!).getByText("Phone switched off");
      expect(reason.getAttribute("title")).toBe("Phone switched off");
    });
  });

  describe("attendance wording and the post-interview outcome (T-2469, T-2470)", () => {
    const statusCell = () => screen.getAllByRole("row")[1]!.querySelectorAll("td")[6]!;

    it("reads a moved Scheduled round as Rescheduled and a never-moved one as Scheduled", () => {
      show([interview({ rescheduleCount: 1, originalScheduledAt: "2026-11-25T05:30:00Z" })]);
      expect(within(statusCell()).getByText("Rescheduled")).toBeTruthy();
      cleanup();
      show([interview()]);
      expect(within(statusCell()).getByText("Scheduled")).toBeTruthy();
    });

    it("reads a No show as Not attended, and keeps its reason under the badge", () => {
      show([interview({ status: "NO_SHOW", lastNote: "Phone switched off" })]);
      expect(within(statusCell()).getByText("Not attended")).toBeTruthy();
      expect(within(statusCell()).getByText("Phone switched off")).toBeTruthy();
      expect(within(statusCell()).queryByText("No show")).toBeNull();
    });

    it("shows the submission's post-interview outcome under the result, only when it has one", () => {
      show([interview()]);
      expect(within(statusCell()).queryByText("HR select")).toBeNull();
      cleanup();
      const base = interview();
      show([
        interview({
          status: "COMPLETED",
          result: "HOLD",
          lastNote: "Client to decide",
          submission: { ...base.submission, postInterviewStatus: "SHORTLISTED" },
        }),
      ]);
      expect(within(statusCell()).getByText("Hold")).toBeTruthy();
      expect(within(statusCell()).getByText("Shortlisted")).toBeTruthy();
      expect(within(statusCell()).getByText("Client to decide")).toBeTruthy();
    });

    it("shows the reason of the post-interview outcome under its badge, only when one was given", () => {
      const base = interview();
      show([
        interview({
          status: "COMPLETED",
          submission: { ...base.submission, postInterviewStatus: "HR_SELECT", postInterviewNote: "HR liked the trial" },
        }),
      ]);
      const note = within(statusCell()).getByText("HR liked the trial");
      expect(note.getAttribute("title")).toBe("HR liked the trial");
      expect(note.parentElement?.textContent).toContain("HR select");
      cleanup();
      show([interview({ submission: { ...base.submission, postInterviewStatus: null, postInterviewNote: "Stale" } })]);
      expect(within(statusCell()).queryByText("Stale")).toBeNull();
    });

    it("hides a Rejected outcome the candidate moved past, and keeps it at any earlier stage (T-2507)", () => {
      const base = interview();
      const rejected = { ...base.submission, postInterviewStatus: "REJECTED" as const, postInterviewNote: "Failed the trial" };
      show([interview({ submission: { ...rejected, stage: "SELECTED" } })]);
      expect(within(statusCell()).queryByText("Rejected")).toBeNull();
      expect(within(statusCell()).queryByText("Failed the trial")).toBeNull();
      cleanup();
      show([interview({ submission: { ...rejected, stage: "INTERVIEW_SCHEDULED" } })]);
      expect(within(statusCell()).getByText("Rejected")).toBeTruthy();
    });
  });
});

describe("InterviewTable client form (T-2509)", () => {
  const button = () => screen.queryByRole("button", { name: "Client form round 2 for Deepa Rao" });

  it("offers it only where the API lets the caller fill it", () => {
    show([interview({ canFillClientForm: false })]);
    expect(button()).toBeNull();
    cleanup();
    show([interview({ canFillClientForm: true })]);
    expect(button()).toBeTruthy();
    expect(form.useSubmission).not.toHaveBeenCalled();
  });

  it("reads the submission, then opens the board's Fill client form; Cancel closes it", async () => {
    form.useSubmission.mockReturnValue({ data: undefined, error: null });
    show([interview({ canFillClientForm: true })]);
    await userEvent.click(button()!);
    expect(form.useSubmission).toHaveBeenCalledWith("s1");
    expect(screen.getByText("Loading the client form.")).toBeTruthy();
    cleanup();
    form.useSubmission.mockReturnValue({
      data: {
        id: "s1",
        candidate: { name: "Deepa Rao" },
        requirement: { title: "Driver", client: { name: "Deepa Logistics" } },
        clientFields: [{ id: "f1", label: "Qualification", type: "TEXT", options: [], required: true, position: 0 }],
        clientFieldAnswers: [],
        missingCandidateDetails: [],
      },
      error: null,
    });
    show([interview({ canFillClientForm: true })]);
    await userEvent.click(button()!);
    expect(screen.getByLabelText(/Qualification/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "Fill client form" })).toBeNull();
  });

  it("says why when the submission cannot be read", async () => {
    form.useSubmission.mockReturnValue({ data: undefined, error: new Error("down") });
    show([interview({ canFillClientForm: true })]);
    await userEvent.click(button()!);
    expect(screen.getByText("The client form could not be opened.")).toBeTruthy();
  });
});
