// @vitest-environment jsdom
import type { Role } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { IncentivesTab } from "./incentives-tab";
import type { Incentive } from "./queries";

const list = vi.hoisted(() => ({ items: [] as unknown[], role: "RECRUITER" }));

vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: list.role }) }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: new URLSearchParams(), page: 1 }) }));
vi.mock("./expected-incentives", () => ({ ExpectedIncentives: () => <div data-testid="expected" /> }));
vi.mock("@/components/patterns/earnings-tiles", () => ({ EarningsTiles: () => null }));
vi.mock("./pay-sheet", () => ({ PaySheet: () => null }));
vi.mock("./reason-dialog", () => ({ ReasonDialog: () => null }));
vi.mock("./queries", () => ({
  useIncentives: () => ({ data: { items: list.items, total: list.items.length, page: 1, pageSize: 20, totals: { pendingPaise: 0, approvedPaise: 0, paidPaise: 0 } }, isPending: false, error: null, isFetching: false }),
  useMyIncentiveEarnings: () => ({ data: undefined, isPending: false, error: null }),
  useApproveIncentive: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe("IncentivesTab: the Expected section (T-2514)", () => {
  beforeEach(installDomPolyfills);
  afterEach(cleanup);

  it.each<[Role, number]>([
    ["RECRUITER", 1],
    ["TL", 1],
    ["MANAGER", 1],
    ["BOSS", 1],
    ["ACCOUNTS", 0],
  ])("a %s gets it %i times: Accounts reads raised incentives only", (role, times) => {
    list.role = role;
    render(<IncentivesTab role={role} setParams={vi.fn()} />);
    expect(screen.queryAllByTestId("expected")).toHaveLength(times);
  });

  it("points an empty list to the Expected section", () => {
    render(<IncentivesTab role="RECRUITER" setParams={vi.fn()} />);
    expect(screen.getByText("An incentive is raised on its due day. Until then it shows under Expected.")).toBeTruthy();
  });
});

describe("IncentivesTab: when a row is due and paid (T-2563)", () => {
  beforeEach(installDomPolyfills);
  afterEach(() => {
    cleanup();
    list.items = [];
  });

  const row: Incentive = {
    id: "i",
    code: 1,
    ruleName: "Joining bonus",
    kind: "PER_JOINING",
    recipient: { id: "r", name: "Deepa", role: "RECRUITER" },
    candidate: { id: "c", code: 1, name: "Deepa K" },
    joiningDate: "2026-11-03",
    joiningStatus: "JOINED",
    month: "2026-11",
    basisPoints: null,
    ratePaise: 100_000,
    feePaise: null,
    joiningCount: null,
    topUpSeq: 0,
    amountPaise: 100_000,
    amountBeforeDropPaise: null,
    dueOn: "2026-12-03",
    payoutBucket: "DUE",
    receiptOn: null,
    status: "PENDING",
    onHold: false,
    holdReason: null,
    approvedBy: null,
    reason: null,
    paidVia: null,
    paidOn: null,
    method: null,
    reference: null,
    payslip: null,
    createdAt: "2026-11-03T00:00:00.000Z",
  };
  const show = (over: Partial<Incentive>) => {
    list.items = [{ ...row, ...over }];
    render(<IncentivesTab role="RECRUITER" setParams={vi.fn()} />);
  };

  it("says Once the client pays, as Lineups does, with the terms day beside it", () => {
    show({ payoutBucket: "EXPECTED" });
    expect(screen.getByText("Once the client pays")).toBeTruthy();
    expect(screen.getByText("By terms: 3 Dec 2026")).toBeTruthy();
  });

  it("shows the plain due day once the client has paid", () => {
    show({});
    expect(screen.getByText("3 Dec 2026")).toBeTruthy();
    expect(screen.queryByText("Once the client pays")).toBeNull();
  });

  it("shows how much a payslip paid and the bank day", () => {
    show({ status: "PAID", payoutBucket: "RECEIVED", paidVia: "PAYSLIP", payslip: { id: "p", code: 4, state: "PAID", paidOn: "2026-12-10" } });
    expect(screen.getByText("₹1,000")).toBeTruthy();
    expect(screen.getByText("On payslip PAY-0004 · paid on 10 Dec 2026")).toBeTruthy();
  });

  it("shows no payment line on a row not paid", () => {
    show({ status: "APPROVED" });
    expect(screen.queryByText(/payslip|paid on/)).toBeNull();
  });
});
