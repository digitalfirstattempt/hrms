// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AdvanceBalance } from "./advance-balance";
import { ClientApprovalBadge } from "./client-approval-badge";
import { ClientStatusBadge } from "./client-status-badge";
import { ClientsViewSwitch } from "./clients-view-switch";
import { ContractChip } from "./contract-chip";
import { canSeeEscalations, canWriteClients } from "./format";
import { OnboardingStatusBadge } from "./onboarding-status-badge";
import { escalationSummary } from "./rate-escalation-text";
import { RenewalStatusBadge } from "./renewal-status-badge";
import { TermLines } from "./term-lines";

const mocks = vi.hoisted(() => ({ role: "BOSS" as string, deposits: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("../../invoices/_components/queries", () => ({ useDeposits: mocks.deposits }));

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "BOSS";
});
afterEach(cleanup);

describe("role helpers", () => {
  it("only the Owner and Managers write clients and see escalations", () => {
    expect(["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"].filter((r) => canWriteClients(r as never))).toEqual(["BOSS", "MANAGER"]);
    expect(["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"].filter((r) => canSeeEscalations(r as never))).toEqual(["BOSS", "MANAGER"]);
  });
});

describe("badges", () => {
  it("print the label of every client status and approval status", () => {
    render(
      <>
        <ClientStatusBadge status="ACTIVE" />
        <ClientStatusBadge status="ON_HOLD" />
        <ClientStatusBadge status="CLOSED" />
        <ClientApprovalBadge status="PENDING" />
        <ClientApprovalBadge status="APPROVED" />
        <ClientApprovalBadge status="REJECTED" />
        <OnboardingStatusBadge status="PENDING" />
        <OnboardingStatusBadge status="REJECTED" />
      </>,
    );
    for (const text of ["Active", "On hold", "Closed", "Waiting for review", "Rejected"]) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Approved").length).toBe(1);
  });

  it("the renewal badge says nothing until a decision is made", () => {
    const none = render(<RenewalStatusBadge status={null} />);
    expect(none.container.textContent).toBe("");
    none.unmount();
    render(
      <>
        <RenewalStatusBadge status="RENEWED" />
        <RenewalStatusBadge status="NOT_RENEWING" />
        <RenewalStatusBadge status="LAPSED" />
      </>,
    );
    expect(screen.getByText("Renewed")).toBeTruthy();
    expect(screen.getByText("Not renewing")).toBeTruthy();
    expect(screen.getByText("Lapsed")).toBeTruthy();
  });

  it("the contract chip counts days and hides without a date", () => {
    const hidden = render(<ContractChip days={null} />);
    expect(hidden.container.textContent).toBe("");
    hidden.unmount();
    render(<ContractChip days={6} />);
    expect(screen.getByText("Contract ends in 6 days")).toBeTruthy();
  });
});

describe("ClientsViewSwitch", () => {
  it("gives the Owner Clients, Onboarding and Renewals", () => {
    render(<ClientsViewSwitch current="list" />);
    expect(screen.getByRole("link", { name: /Onboarding/ }).getAttribute("href")).toBe("/clients/onboarding");
    expect(screen.getByRole("link", { name: /Renewals/ }).getAttribute("href")).toBe("/clients/renewals");
  });

  it("gives a TL and Accounts only Renewals beside the list", () => {
    mocks.role = "TL";
    const tl = render(<ClientsViewSwitch current="list" />);
    expect(screen.queryByRole("link", { name: /Onboarding/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Renewals/ })).toBeTruthy();
    tl.unmount();
    mocks.role = "ACCOUNTS";
    render(<ClientsViewSwitch current="renewals" />);
    expect(screen.queryByRole("link", { name: /Onboarding/ })).toBeNull();
  });

  it("shows nothing to a Recruiter, who has only the list", () => {
    mocks.role = "RECRUITER";
    const view = render(<ClientsViewSwitch current="list" />);
    expect(view.container.textContent).toBe("");
  });
});

describe("escalationSummary", () => {
  const base = { kind: "PERCENT" as const, basisPoints: 500, nextOn: "2027-04-01", repeatMonths: 12 };
  it("words a percentage rise that repeats yearly", () => {
    expect(escalationSummary(base)).toBe("+5% on 1 Apr 2027, then every year");
  });
  it("words multi-year, monthly and odd-month repeats and a single run", () => {
    expect(escalationSummary({ ...base, repeatMonths: 24 })).toBe("+5% on 1 Apr 2027, then every 2 years");
    expect(escalationSummary({ ...base, repeatMonths: 1 })).toBe("+5% on 1 Apr 2027, then every month");
    expect(escalationSummary({ ...base, repeatMonths: 6 })).toBe("+5% on 1 Apr 2027, then every 6 months");
    expect(escalationSummary({ ...base, repeatMonths: null })).toBe("+5% on 1 Apr 2027, once");
  });
  it("names fixed terms by their label, and a percent kind with no figure the same way", () => {
    expect(escalationSummary({ ...base, kind: "FIXED_TERMS", basisPoints: null, repeatMonths: null })).toBe("Fixed new terms on 1 Apr 2027, once");
    expect(escalationSummary({ ...base, basisPoints: null })).toBe("Percentage rise on 1 Apr 2027, then every year");
  });
});

describe("TermLines", () => {
  const terms = (over: Record<string, unknown>) =>
    ({ model: "FLAT", feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [], ...over }) as never;

  it("flat: no fee yet, or the fee per placement, with a minimum", () => {
    const empty = render(<TermLines terms={terms({})} />);
    expect(screen.getByText("No fee agreed yet")).toBeTruthy();
    empty.unmount();
    render(<TermLines terms={terms({ feePaise: 5000000, minFeePaise: 1000000 })} />);
    expect(screen.getByText(/50,000.* per placement/)).toBeTruthy();
    expect(screen.getByText(/Minimum .*10,000/)).toBeTruthy();
  });

  it("per head and retainer print their money from paise", () => {
    const head = render(<TermLines terms={terms({ model: "PER_HEAD", feePaise: 250000 })} />);
    expect(screen.getByText(/2,500.* per head, per month/)).toBeTruthy();
    head.unmount();
    render(<TermLines terms={terms({ model: "RETAINER", feePaise: 9000000 })} />);
    expect(screen.getByText(/90,000.* a month, whatever the head count/)).toBeTruthy();
  });

  it("markup and cost plus name their base; cost plus passes employer cost through", () => {
    const markup = render(<TermLines terms={terms({ model: "MARKUP", feeBasisPoints: 800, feeBase: "GROSS_PAY" })} />);
    expect(screen.getByText("8% markup on gross pay")).toBeTruthy();
    markup.unmount();
    render(<TermLines terms={terms({ model: "COST_PLUS", feeBasisPoints: 1250, feeBase: "EMPLOYER_COST" })} />);
    expect(screen.getByText(/12.5% margin on gross pay plus employer contributions, employer cost passed through/)).toBeTruthy();
  });

  it("percent of CTC and slabs", () => {
    const pct = render(<TermLines terms={terms({ model: "PERCENT_OF_CTC", feeBasisPoints: 833 })} />);
    expect(screen.getByText("8.33% of annual CTC")).toBeTruthy();
    pct.unmount();
    render(
      <TermLines
        terms={terms({
          model: "SLAB",
          slabs: [
            { upToCtcPaise: 30000000, flatPaise: 2500000, basisPoints: null },
            { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
            { upToCtcPaise: null, flatPaise: null, basisPoints: null },
          ],
        })}
      />,
    );
    expect(screen.getByText(/Up to .*3,00,000: .*25,000/)).toBeTruthy();
    expect(screen.getByText("Above that: 10% of CTC")).toBeTruthy();
    expect(screen.getByText("Above that: 0% of CTC")).toBeTruthy();
  });

  it("milestones list their share and timing, with the instalment total", () => {
    render(
      <TermLines
        terms={terms({
          model: "MILESTONE",
          feePaise: 6000000,
          milestones: [
            { label: "On joining", shareBasisPoints: 5000, afterDays: 0 },
            { label: "After probation", shareBasisPoints: 5000, afterDays: 90 },
          ],
        })}
      />,
    );
    expect(screen.getByText(/60,000.* in instalments/)).toBeTruthy();
    expect(screen.getByText("On joining: 50%, on joining")).toBeTruthy();
    expect(screen.getByText("After probation: 50%, 90 days after joining")).toBeTruthy();
  });

  it("milestones with no total show no instalment line", () => {
    render(<TermLines terms={terms({ model: "MILESTONE", milestones: [] })} />);
    expect(screen.queryByText(/in instalments/)).toBeNull();
  });
});

describe("AdvanceBalance", () => {
  const deposit = (over: Record<string, unknown> = {}) => ({ id: "d1", title: "Advance Oct", autoOffset: true, expiresOn: "2026-12-31", balancePaise: 5000000, ...over });
  const result = (items: unknown[], heldPaise = 5000000) => ({ data: { items, heldPaise }, error: null, isPending: false });

  it("asks for open advances of the client and prints the held total and each advance", () => {
    mocks.deposits.mockReturnValue(result([deposit(), deposit({ id: "d2", title: "Advance Nov", autoOffset: false, expiresOn: null, balancePaise: 100000 })]));
    render(<AdvanceBalance clientId="c1" />);
    expect(mocks.deposits).toHaveBeenCalledWith({ clientId: "c1", kind: "ADVANCE", status: "OPEN", page: 1, pageSize: 20 });
    expect(screen.getAllByText(/50,000/).length).toBeGreaterThan(0);
    expect(screen.getByText(/offsets staffing invoices, until 31 Dec 2026/)).toBeTruthy();
    expect(screen.getByText(/no automatic offset/)).toBeTruthy();
  });

  it("says no advance is held, shows a skeleton while loading and the API error on failure", () => {
    mocks.deposits.mockReturnValue(result([], 0));
    const empty = render(<AdvanceBalance clientId="c1" />);
    expect(screen.getByText(/No advance held/)).toBeTruthy();
    empty.unmount();
    mocks.deposits.mockReturnValue({ data: undefined, error: null, isPending: true });
    const loading = render(<AdvanceBalance clientId="c1" />);
    expect(screen.queryByText(/No advance held/)).toBeNull();
    loading.unmount();
    mocks.deposits.mockReturnValue({ data: undefined, error: new ApiError(500, ["Deposits failed."]), isPending: false });
    render(<AdvanceBalance clientId="c1" />);
    expect(screen.getByText(/Deposits failed\./)).toBeTruthy();
  });
});
