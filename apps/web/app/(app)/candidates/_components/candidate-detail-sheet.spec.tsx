// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateDetailSheet } from "./candidate-detail-sheet";

const mocks = vi.hoisted(() => ({ candidate: undefined as unknown, add: vi.fn(), blocked: [] as string[] }));

vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "m1", role: "MANAGER" }) }));
vi.mock("@/lib/permissions", () => ({ useCan: (module: string, action: string) => !mocks.blocked.includes(`${module}.${action}`) }));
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
vi.mock("./candidate-history", () => ({ CandidateHistory: () => <p>History body</p> }));
vi.mock("./candidate-interviews", () => ({ CandidateInterviews: () => null }));
vi.mock("./candidate-joinings", () => ({ CandidateJoinings: () => null }));
vi.mock("./candidate-lineup", () => ({ CandidateLineup: () => null }));
vi.mock("./candidate-payouts", () => ({ CandidatePayouts: () => null }));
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
afterEach(() => {
  mocks.blocked = [];
  cleanup();
});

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

describe("CandidateDetailSheet sections on a phone (T-2138)", () => {
  it("offers the same sections in one select as in the tab row, which only shows from md up", async () => {
    open({});
    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent);
    const select = screen.getByRole("combobox", { name: "Candidate section" });
    expect(select.className).toContain("md:hidden");
    const row = screen.getByRole("tablist").className.split(" ");
    expect(row).toContain("hidden");
    expect(row).toContain("md:inline-flex");
    expect(row).not.toContain("inline-flex");
    await userEvent.setup().click(select);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(tabs);
  });

  it("opens the section picked in the select", async () => {
    open({});
    const user = userEvent.setup();
    expect(screen.queryByText("History body")).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Candidate section" }));
    await user.click(screen.getByRole("option", { name: "History" }));
    expect(screen.getByText("History body")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Candidate section" }).textContent).toBe("History");
  });

  it("leaves a section the person may not open out of the select", async () => {
    mocks.blocked = ["candidate_merge.view", "vendor_payouts.view", "incentives.view"];
    open({ canEdit: false });
    await userEvent.setup().click(screen.getByRole("combobox", { name: "Candidate section" }));
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toContain("Details");
    expect(options).not.toContain("Merge");
    expect(options).not.toContain("Payout & incentive");
  });
});
