// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RenewalsView } from "./renewals-view";

const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  params: new URLSearchParams(),
  setParams: vi.fn(),
  useAgreementRenewals: vi.fn(),
  useRateEscalationWorklist: vi.fn(),
}));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ searchParams: mocks.params, page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./renewal-queries", () => ({ useAgreementRenewals: mocks.useAgreementRenewals, useRateEscalationWorklist: mocks.useRateEscalationWorklist }));
vi.mock("./clients-view-switch", () => ({ ClientsViewSwitch: () => null }));
vi.mock("./agreement-renewal-actions", () => ({ AgreementRenewalActions: (p: { clientId: string }) => <span>agreement actions {p.clientId}</span> }));
vi.mock("./rate-escalation-actions", () => ({ RateEscalationActions: (p: { clientId: string }) => <span>escalation actions {p.clientId}</span> }));

const client = { id: "c1", code: 7, name: "Deepa Foods" };
const agreement = (over: Record<string, unknown> = {}) => ({
  id: "a1",
  client,
  title: "MSA 2026",
  expiresOn: "2026-11-20",
  expiry: { state: "EXPIRING", daysLeft: 7 },
  renewalStatus: null,
  ...over,
});
const escalation = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  client,
  kind: "PERCENT",
  basisPoints: 500,
  nextOn: "2027-04-01",
  repeatMonths: 12,
  dueState: "SCHEDULED",
  proposeFrom: "2027-02-01",
  reason: "Annual review",
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  data: { items, total: items.length, page: 1, pageSize: 20, withinDays: 30, ...extra },
  isPending: false,
  error: null,
  isFetching: false,
});

const show = (role = "BOSS", query = "") => {
  mocks.role = role;
  mocks.params = new URLSearchParams(query);
  return render(<RenewalsView />);
};

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.useAgreementRenewals.mockReturnValue(page([agreement()]));
  mocks.useRateEscalationWorklist.mockReturnValue(page([escalation()]));
});
afterEach(cleanup);

describe("RenewalsView access", () => {
  it.each(["RECRUITER"])("%s sees No access and never calls the API", (role) => {
    show(role);
    expect(screen.getByText("No access")).toBeTruthy();
    expect(mocks.useAgreementRenewals).not.toHaveBeenCalled();
  });

  it.each(["BOSS", "MANAGER", "TL", "ACCOUNTS"])("%s can open the page", (role) => {
    show(role);
    expect(screen.getByText("Renewals and rate escalation")).toBeTruthy();
  });

  it("only the Owner and Managers get the action column and buttons", () => {
    show("BOSS");
    expect(screen.getByRole("columnheader", { name: "Action" })).toBeTruthy();
    expect(screen.getByText("agreement actions c1")).toBeTruthy();
    cleanup();
    show("MANAGER");
    expect(screen.getByText("agreement actions c1")).toBeTruthy();
    for (const role of ["TL", "ACCOUNTS"]) {
      cleanup();
      show(role);
      expect(screen.queryByRole("columnheader", { name: "Action" })).toBeNull();
      expect(screen.queryByText(/agreement actions/)).toBeNull();
    }
  });
});

describe("RenewalsView agreements", () => {
  it("asks for the to-decide view by default and with the URL's search, view and page", () => {
    show();
    expect(mocks.useAgreementRenewals).toHaveBeenCalledWith({ q: undefined, view: "OPEN", page: 1, pageSize: 20 });
    cleanup();
    show("BOSS", "q=deepa&view=LAPSED");
    expect(mocks.useAgreementRenewals).toHaveBeenLastCalledWith({ q: "deepa", view: "LAPSED", page: 1, pageSize: 20 });
    cleanup();
    show("BOSS", "view=BAD");
    expect(mocks.useAgreementRenewals).toHaveBeenLastCalledWith({ q: undefined, view: "OPEN", page: 1, pageSize: 20 });
  });

  it("prints the client link to its sheet, code, agreement, expiry text and the end date", () => {
    mocks.useAgreementRenewals.mockReturnValue(
      page([
        agreement(),
        agreement({ id: "a2", title: "SLA", expiry: { state: "EXPIRED", daysLeft: -3 }, renewalStatus: "LAPSED" }),
        agreement({ id: "a3", title: "Addendum", expiry: { state: "EXPIRED", daysLeft: -1 } }),
        agreement({ id: "a4", title: "Today", expiry: { state: "EXPIRING", daysLeft: 0 } }),
        agreement({ id: "a5", title: "Tomorrow", expiry: { state: "EXPIRING", daysLeft: 1 } }),
        agreement({ id: "a6", title: "Open ended", expiresOn: null, expiry: { state: "NONE", daysLeft: null } }),
      ]),
    );
    show();
    expect(screen.getAllByRole("link", { name: "Deepa Foods" })[0]!.getAttribute("href")).toBe("/clients?open=c1");
    expect(screen.getAllByText("CLI-0007")).toHaveLength(6);
    expect(screen.getByText("Expires in 7 days")).toBeTruthy();
    expect(screen.getByText("Expired 3 days ago")).toBeTruthy();
    expect(screen.getByText("Expired yesterday")).toBeTruthy();
    expect(screen.getByText("Expires today")).toBeTruthy();
    expect(screen.getByText("Expires tomorrow")).toBeTruthy();
    expect(screen.getByText("No expiry date")).toBeTruthy();
    expect(screen.getByText("Lapsed")).toBeTruthy();
    expect(screen.getAllByText("20 Nov 2026").length).toBeGreaterThan(0);
  });

  it("changes the view with the select; To decide clears the param and the page", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("combobox", { name: "Filter by renewal" }));
    await user.click(screen.getByRole("option", { name: "Lapsed" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ view: "LAPSED", page: null });
    cleanup();
    show("BOSS", "view=LAPSED");
    await user.click(screen.getByRole("combobox", { name: "Filter by renewal" }));
    await user.click(screen.getByRole("option", { name: "To decide" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ view: null, page: null });
  });

  it("searches and pages", async () => {
    const user = userEvent.setup();
    mocks.useAgreementRenewals.mockReturnValue(page([agreement()], { total: 45, page: 2 }));
    show();
    await user.type(screen.getByRole("textbox", { name: "Search agreements" }), "msa{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "msa", page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });

  it("has empty states for the to-decide view (with the window and a search hint) and for a status", () => {
    mocks.useAgreementRenewals.mockReturnValue(page([]));
    const open = show();
    expect(screen.getByText("Nothing to renew")).toBeTruthy();
    expect(screen.getByText("No agreement ends within 30 days or is waiting after its end date.")).toBeTruthy();
    open.unmount();
    const searched = show("BOSS", "q=zzz");
    expect(screen.getByText(/Try another search\./)).toBeTruthy();
    searched.unmount();
    show("BOSS", "view=LAPSED");
    expect(screen.getByText("Nothing here")).toBeTruthy();
    expect(screen.getByText("No agreement has this status.")).toBeTruthy();
  });

  it("shows skeletons while loading and the API error on failure", () => {
    mocks.useAgreementRenewals.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const loading = show();
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    mocks.useAgreementRenewals.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Renewals failed."]), isFetching: false });
    show();
    expect(screen.getByText(/Renewals failed\./)).toBeTruthy();
  });
});

describe("RenewalsView rate escalations", () => {
  it("opens the tab through the URL and switching tabs resets every filter", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("tab", { name: "Rate escalations" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ tab: "escalations", page: null, q: null, view: null, status: null, due: null });
    cleanup();
    show("BOSS", "tab=escalations");
    expect(screen.getByRole("tab", { name: "Rate escalations" }).getAttribute("aria-selected")).toBe("true");
    await user.click(screen.getByRole("tab", { name: "Agreements" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ tab: null, page: null, q: null, view: null, status: null, due: null });
  });

  it("asks for active schedules by default, and with the URL's filters", () => {
    show("BOSS", "tab=escalations");
    expect(mocks.useRateEscalationWorklist).toHaveBeenCalledWith({ q: undefined, status: "ACTIVE", due: undefined, page: 1, pageSize: 20 });
    cleanup();
    show("BOSS", "tab=escalations&q=deepa&status=ENDED");
    expect(mocks.useRateEscalationWorklist).toHaveBeenLastCalledWith({ q: "deepa", status: "ENDED", due: undefined, page: 1, pageSize: 20 });
    cleanup();
    show("BOSS", "tab=escalations&due=1");
    expect(mocks.useRateEscalationWorklist).toHaveBeenLastCalledWith({ q: undefined, status: "ACTIVE", due: true, page: 1, pageSize: 20 });
  });

  it("prints the summary, due state, reason and actions for writers", () => {
    mocks.useRateEscalationWorklist.mockReturnValue(
      page([escalation(), escalation({ id: "e2", dueState: "DUE" }), escalation({ id: "e3", dueState: "OVERDUE" }), escalation({ id: "e4", dueState: null })]),
    );
    show("BOSS", "tab=escalations");
    expect(screen.getAllByText("+5% on 1 Apr 2027, then every year")).toHaveLength(4);
    expect(screen.getByText("From 1 Feb 2027")).toBeTruthy();
    expect(screen.getByText("Ready to propose", { selector: "span" })).toBeTruthy();
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getAllByText("Annual review")).toHaveLength(4);
    expect(screen.getAllByText("escalation actions c1")).toHaveLength(4);
  });

  it("a TL reads schedules without actions", () => {
    show("TL", "tab=escalations");
    expect(screen.getByText("+5% on 1 Apr 2027, then every year")).toBeTruthy();
    expect(screen.queryByText(/escalation actions/)).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "Action" })).toBeNull();
  });

  it("the schedule filter offers Active, Ready to propose and Ended with the right params", async () => {
    const user = userEvent.setup();
    show("BOSS", "tab=escalations");
    await user.click(screen.getByRole("combobox", { name: "Filter schedules" }));
    await user.click(screen.getByRole("option", { name: "Ready to propose" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: null, due: "1", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter schedules" }));
    await user.click(screen.getByRole("option", { name: "Ended" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ status: "ENDED", due: null, page: null });
    cleanup();
    show("BOSS", "tab=escalations&status=ENDED");
    await user.click(screen.getByRole("combobox", { name: "Filter schedules" }));
    await user.click(screen.getByRole("option", { name: "Active" }));
    expect(mocks.setParams).toHaveBeenLastCalledWith({ status: null, due: null, page: null });
  });

  it("shows Ready to propose as the selected filter when due=1", () => {
    show("BOSS", "tab=escalations&due=1");
    expect(within(screen.getByRole("combobox", { name: "Filter schedules" })).getByText("Ready to propose")).toBeTruthy();
  });

  it("searches and pages", async () => {
    const user = userEvent.setup();
    mocks.useRateEscalationWorklist.mockReturnValue(page([escalation()], { total: 45, page: 2 }));
    show("BOSS", "tab=escalations");
    await user.type(screen.getByRole("textbox", { name: "Search rate escalations" }), "deepa{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "3" });
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    await user.click(screen.getByRole("button", { name: /Previous/ }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: null });
  });

  it("has an empty state with a hint that mentions filters only when one is on", () => {
    mocks.useRateEscalationWorklist.mockReturnValue(page([]));
    const plain = show("BOSS", "tab=escalations");
    expect(screen.getByText("No rate escalations")).toBeTruthy();
    expect(screen.queryByText(/Try another filter or search/)).toBeNull();
    plain.unmount();
    show("BOSS", "tab=escalations&status=ENDED");
    expect(screen.getByText(/Try another filter or search\./)).toBeTruthy();
  });

  it("shows skeletons while loading and the API error on failure", () => {
    mocks.useRateEscalationWorklist.mockReturnValue({ data: undefined, isPending: true, error: null, isFetching: true });
    const loading = show("BOSS", "tab=escalations");
    expect(screen.queryByRole("table")).toBeNull();
    loading.unmount();
    mocks.useRateEscalationWorklist.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Schedules failed."]), isFetching: false });
    show("BOSS", "tab=escalations");
    expect(screen.getByText(/Schedules failed\./)).toBeTruthy();
  });
});
