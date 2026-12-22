// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateDetailSheet } from "./candidate-detail-sheet";

const mocks = vi.hoisted(() => ({ candidate: undefined as unknown, add: vi.fn() }));

vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "m1", role: "MANAGER" }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("@/lib/candidate-fields", () => ({ useCandidateFields: () => ({ data: { items: [] } }) }));
vi.mock("./queries", () => ({
  useCandidate: () => ({ data: mocks.candidate, error: null }),
  useArchiveCandidate: () => ({ mutate: vi.fn(), isPending: false }),
  useDownloadResume: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("./add-to-requirement-action", () => ({
  AddToRequirementAction: (props: { archived: boolean }) => {
    mocks.add(props.archived);
    return null;
  },
}));
vi.mock("./candidate-history", () => ({ CandidateHistory: () => null }));
vi.mock("./candidate-interviews", () => ({ CandidateInterviews: () => null }));
vi.mock("./candidate-joinings", () => ({ CandidateJoinings: () => null }));
vi.mock("./candidate-lineup", () => ({ CandidateLineup: () => null }));
vi.mock("./candidate-payouts", () => ({ CandidatePayouts: () => null, canSeeCandidatePayouts: () => false }));
vi.mock("./candidate-contacts", () => ({ CandidateContacts: () => null }));
vi.mock("./candidate-merge", () => ({ CandidateMerge: () => null }));
vi.mock("./candidate-reassign", () => ({ CandidateReassign: () => <button type="button">Reassign</button> }));
vi.mock("./candidate-notes", () => ({ CandidateNotes: () => null }));
vi.mock("./candidate-privacy", () => ({ CandidatePrivacy: () => null }));
vi.mock("./candidate-submissions", () => ({ CandidateSubmissions: () => null }));

function open(over: Record<string, unknown>) {
  mocks.candidate = {
    id: "c1",
    code: 4,
    name: "Deepa",
    phone: "9000000000",
    email: null,
    customFields: {},
    owner: { id: "r1", name: "Deepa Recruiter" },
    createdAt: "2026-12-01T06:30:00.000Z",
    updatedAt: "2026-12-01T06:30:00.000Z",
    archivedAt: null,
    vendor: null,
    vendorSeat: null,
    resume: null,
    dateOfBirth: null,
    currentCtcPaise: null,
    expectedCtcPaise: null,
    noticePeriodDays: null,
    experienceMonths: null,
    canEdit: true,
    ...over,
  };
  render(<CandidateDetailSheet candidateId="c1" onOpenChange={vi.fn()} onEdit={vi.fn()} />);
}

beforeEach(() => {
  installDomPolyfills();
  mocks.add.mockReset();
});
afterEach(cleanup);

describe("CandidateDetailSheet actions (T-2507)", () => {
  it("offers Edit, Archive, Reassign and Merge on a record the caller may change", () => {
    open({});
    for (const name of [/^Edit$/, /^Archive$/, "Reassign"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Merge" })).toBeTruthy();
    expect(screen.queryByText(/only read this record/)).toBeNull();
    expect(mocks.add).toHaveBeenLastCalledWith(false);
  });

  it("offers no write the API would refuse on a record the caller only reads, and says who works it", () => {
    open({ canEdit: false });
    for (const name of [/^Edit$/, /^Archive$/, "Reassign"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Merge" })).toBeNull();
    expect(screen.getByText(/You can only read this record\. Deepa Recruiter works with this candidate\./)).toBeTruthy();
    expect(screen.getByText("No resume yet.")).toBeTruthy();
    expect(mocks.add).toHaveBeenLastCalledWith(true);
  });
});
