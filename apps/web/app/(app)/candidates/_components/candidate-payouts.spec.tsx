// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CandidatePayouts } from "./candidate-payouts";

const mocks = vi.hoisted(() => ({ role: "RECRUITER", incentives: vi.fn(), payouts: vi.fn() }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "r1", role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("./queries", () => ({ useCandidateIncentives: mocks.incentives, useCandidatePayouts: mocks.payouts }));

const base = {
  id: "i1",
  ruleName: "Deepa rule",
  kind: "PER_JOINING",
  recipient: { id: "r1", name: "Deepa" },
  month: "2026-11",
  basisPoints: null,
  ratePaise: 500_000,
  feePaise: null,
  joiningCount: null,
  topUpSeq: 0,
  amountPaise: 500_000,
  amountBeforeDropPaise: null,
  dueOn: "2026-12-03",
  payoutBucket: "DUE",
  status: "PENDING",
  onHold: false,
  holdReason: null,
};
const slab = { ...base, id: "i2", ruleName: "Slab rule", kind: "SLAB", ratePaise: 150_000, joiningCount: 3, amountPaise: 450_000, payoutBucket: "EXPECTED" };

function show(items: object[], role: Role = "RECRUITER") {
  mocks.role = role;
  mocks.incentives.mockReturnValue({ data: { items, total: items.length, page: 1, pageSize: 20 }, isPending: false, error: null });
  mocks.payouts.mockReturnValue({ data: { items: [], total: 0 }, isPending: false, error: null });
  render(<CandidatePayouts candidateId="c1" />);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("CandidatePayouts: how an incentive was worked out (T-2138)", () => {
  it("shows the calculation of a per-joining incentive, with no slab or cut line", () => {
    show([base]);
    const row = screen.getByRole("listitem");
    expect(row.textContent).toContain("Worked out as ₹5,000 per joining");
    expect(row.textContent).toContain("Due: 3 Dec 2026");
    expect(row.textContent).not.toMatch(/slab|Cut from/i);
  });

  it("shows a monthly slab as the month's amount, never as this candidate's share", () => {
    show([slab]);
    const text = screen.getByRole("listitem").textContent;
    expect(text).toContain("₹4,500");
    expect(text).toContain("Worked out as 3 joinings × ₹1,500");
    expect(text).toContain("one amount for all the joinings counted that month");
    expect(text).toContain("Once the client pays · By terms: 3 Dec 2026");
  });

  it("names the amount before a drop cut it", () => {
    show([{ ...base, amountPaise: 200_000, amountBeforeDropPaise: 500_000 }]);
    expect(screen.getByText(/Cut from ₹5,000 after the drop/)).toBeTruthy();
  });

  it("names the fee only when the API sent it", () => {
    const percent = { ...base, kind: "PERCENT_OF_FEE", ratePaise: null, basisPoints: 1_000 };
    show([percent]);
    expect(screen.getByText("Worked out as 10% of the fee")).toBeTruthy();
    cleanup();
    show([{ ...percent, feePaise: 5_000_000 }], "MANAGER");
    expect(screen.getByText("Worked out as 10% of ₹50,000")).toBeTruthy();
  });

  it("says so when there is none, and shows a failed read", () => {
    show([]);
    expect(screen.getByText(/No incentives from this candidate/)).toBeTruthy();
    cleanup();
    mocks.incentives.mockReturnValue({ data: undefined, isPending: false, error: new Error("x") });
    render(<CandidatePayouts candidateId="c1" />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it.each(["RECRUITER", "TL"] as const)("reads no vendor payouts for %s", (role) => {
    show([base], role);
    expect(mocks.payouts).not.toHaveBeenCalled();
    expect(screen.queryByText("Vendor payouts")).toBeNull();
  });
});
