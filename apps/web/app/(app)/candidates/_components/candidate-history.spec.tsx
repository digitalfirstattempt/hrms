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

  it("shows an empty note when there is no history", () => {
    setup([]);
    expect(screen.getByText("No history yet.")).toBeTruthy();
  });
});
