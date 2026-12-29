// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateHistory } from "./candidate-history";
import type { CandidateHistoryItem } from "./queries";

const queries = vi.hoisted(() => ({ useCandidateHistory: vi.fn() }));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));

const AGENCY = "00000000-0000-4000-8000-000000000001";
const person = (id: string, name: string) => ({ id, name, role: "RECRUITER" as const, agencyId: AGENCY });

const reassign = (over: Partial<CandidateHistoryItem> = {}): CandidateHistoryItem => ({
  id: "o1",
  type: "REASSIGN",
  submissionId: null,
  requirement: null,
  fromStage: null,
  toStage: null,
  fromStatus: null,
  toStatus: null,
  note: null,
  changedBy: person("boss", "Deepa Boss"),
  createdAt: "2026-12-01T06:30:00.000Z",
  approvedRequest: null,
  fromOwner: person("a", "Deepa A"),
  toOwner: person("b", "Deepa B"),
  fromOutcome: null,
  toOutcome: null,
  ...over,
});

const stage = (over: Partial<CandidateHistoryItem> = {}): CandidateHistoryItem => ({
  id: "s1",
  type: "STAGE",
  submissionId: "sub-1",
  requirement: { id: "req-1", code: 3, title: "Driver", client: { id: "cli-1", name: "Acme" } },
  fromStage: null,
  toStage: "INTERESTED",
  fromStatus: null,
  toStatus: null,
  note: null,
  changedBy: person("tl", "Deepa Lead"),
  createdAt: "2026-11-30T06:30:00.000Z",
  approvedRequest: null,
  fromOwner: null,
  toOwner: null,
  fromOutcome: null,
  toOutcome: null,
  ...over,
});

const outcome = (over: Partial<CandidateHistoryItem> = {}): CandidateHistoryItem => ({
  ...stage(),
  id: "t1",
  type: "OUTCOME",
  toStage: null,
  fromOutcome: "HR_SELECT",
  toOutcome: "SHARED_WITH_CLIENT",
  note: "CV sent to the client.",
  createdAt: "2026-12-02T06:30:00.000Z",
  ...over,
});

function setup(items: CandidateHistoryItem[], meId = "me") {
  session.useCurrentUser.mockReturnValue({ id: meId, role: "BOSS" });
  queries.useCandidateHistory.mockReturnValue({ data: { items, total: items.length, page: 1, pageSize: 20 }, isPending: false, error: null });
  return render(<CandidateHistory candidateId="c1" />);
}

beforeEach(() => {
  installDomPolyfills();
  queries.useCandidateHistory.mockReset();
});
afterEach(cleanup);

describe("Candidate history", () => {
  it("shows one badge and the new reason when the same outcome was given again (T-2560)", () => {
    setup([outcome({ fromOutcome: "SHORTLISTED", toOutcome: "SHORTLISTED", note: "Round 2: Shortlisted. On leave" })]);
    expect(screen.getAllByText("Shortlisted")).toHaveLength(1);
    expect(screen.queryByLabelText("to")).toBeNull();
    expect(screen.getByText("Round 2: Shortlisted. On leave")).toBeTruthy();
  });

  it("shows a reassign with who did it, from whom, to whom and when", () => {
    setup([reassign()]);
    expect(screen.getByText("Reassigned from Deepa A to Deepa B")).toBeTruthy();
    expect(screen.getByText(`Deepa Boss · ${formatDateTimeWithYear("2026-12-01T06:30:00.000Z")}`)).toBeTruthy();
  });

  it("says you and You when the reader is the owner or the mover", () => {
    setup([reassign({ changedBy: person("me", "Deepa Me"), toOwner: person("me", "Deepa Me") })]);
    expect(screen.getByText("Reassigned from Deepa A to you")).toBeTruthy();
    expect(screen.getByText(/^You · /)).toBeTruthy();
  });

  it("keeps reassigns and stage moves in the order the API returns them", () => {
    const { container } = setup([reassign({ id: "o2" }), stage(), reassign({ id: "o1", toOwner: person("c", "Deepa C") })]);
    const rows = [...container.querySelectorAll("li")].map((li) => li.textContent ?? "");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Reassigned from Deepa A to Deepa B");
    expect(rows[1]).toContain("Driver");
    expect(rows[2]).toContain("Reassigned from Deepa A to Deepa C");
  });

  it("shows an outcome change with the job, from, to, the reason, who and when (T-2504)", () => {
    setup([outcome()]);
    expect(screen.getByText(/Driver · Acme/)).toBeTruthy();
    expect(screen.getByText("HR select")).toBeTruthy();
    expect(screen.getByLabelText("to")).toBeTruthy();
    expect(screen.getByText("Shared with client")).toBeTruthy();
    expect(screen.getByText("CV sent to the client.")).toBeTruthy();
    expect(screen.getByText(`Deepa Lead · ${formatDateTimeWithYear("2026-12-02T06:30:00.000Z")}`)).toBeTruthy();
  });

  it("shows only the new outcome when there was none before, and You for the reader's own change", () => {
    setup([outcome({ fromOutcome: null, note: null, changedBy: person("me", "Deepa Me") })]);
    expect(screen.queryByLabelText("to")).toBeNull();
    expect(screen.queryByText("HR select")).toBeNull();
    expect(screen.getByText("Shared with client")).toBeTruthy();
    expect(screen.getByText(/^You · /)).toBeTruthy();
  });

  it("keeps outcome changes, stage moves and reassigns in the order the API returns them", () => {
    const { container } = setup([outcome(), reassign(), stage()]);
    const rows = [...container.querySelectorAll("li")].map((li) => li.textContent ?? "");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Shared with client");
    expect(rows[1]).toContain("Reassigned from");
    expect(rows[2]).toContain("Put forward at");
  });

  it("shows an empty note when there is no history", () => {
    setup([]);
    expect(screen.getByText("No history yet.")).toBeTruthy();
  });
});

describe("Candidate history: an outcome taken back (T-2509)", () => {
  it("shows the row with No outcome and why", () => {
    setup([outcome({ toOutcome: null, note: "Round 1 was changed from Completed to Scheduled." })]);
    expect(screen.getByText("HR select")).toBeTruthy();
    expect(screen.getByText("No outcome")).toBeTruthy();
    expect(screen.getByText("Round 1 was changed from Completed to Scheduled.")).toBeTruthy();
  });
});
