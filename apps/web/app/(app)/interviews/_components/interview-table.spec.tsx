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
      candidate: { id: "c1", code: 7, name: "Deepa Rao", currentCompany: null },
      requirement: { id: "r1", code: 3, title: "Driver", client: { id: "k1", name: "Deepa Logistics" } },
    },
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
    expect(headers.slice(0, 6)).toEqual(["Candidate", "Client / Opening", "When", "Round", "Status", "Stage"]);
    expect(screen.getByText("DR")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Deepa Rao" }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c1");
    expect(screen.getByText("CAND-0007")).toBeTruthy();
  });

  it("shows the client over the opening as two lines", () => {
    show([interview()]);
    const cell = screen.getAllByRole("cell")[1]!;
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
    const statusCell = screen.getAllByRole("row")[1]!.querySelectorAll("td")[4]!;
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
});
