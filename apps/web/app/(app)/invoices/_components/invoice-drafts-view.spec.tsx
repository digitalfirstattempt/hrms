// @vitest-environment jsdom
import { REPLACEMENT_ALREADY_BILLED } from "@fa/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { InvoiceDraftsView } from "./invoice-drafts-view";

const mocks = vi.hoisted(() => ({ issue: vi.fn() }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/invoices/drafts", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "ACCOUNTS" }) }));
vi.mock("@/components/patterns/page-header", () => ({ PageHeader: () => null }));
vi.mock("./queries", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false, error: null });
  const draft = {
    id: "d1",
    code: 7,
    kind: "PLACEMENT",
    status: "APPROVED",
    clientId: "k",
    clientName: "Deepa Logistics",
    candidateCount: 1,
    joiningIds: ["j2"],
    submissionIds: [],
    billingMonth: null,
    invoiceDate: null,
    dueDate: null,
    notes: null,
    invoice: null,
    createdBy: { id: "me", name: "Deepa" },
    submittedBy: { id: "me", name: "Deepa" },
    decidedBy: null,
    decisionNote: null,
    createdAt: "2026-12-01T05:00:00Z",
    updatedAt: "2026-12-01T05:00:00Z",
  };
  return {
    useInvoiceDrafts: () => ({ data: { items: [draft], total: 1, page: 1, pageSize: 20, pendingCount: 0 }, isPending: false, error: null, isFetching: false }),
    useInvoiceDraftChanges: () => ({ data: undefined, isPending: true, error: null }),
    useInvoiceDraftStep: idle,
    useUpdateInvoiceDraft: idle,
    useIssueInvoiceDraft: () => ({ mutate: mocks.issue, isPending: false, error: null }),
  };
});

beforeEach(() => {
  installDomPolyfills();
  mocks.issue.mockReset();
});
afterEach(cleanup);

const confirmBox = () => screen.queryByRole("checkbox", { name: /Bill the full fee for the replacement too/ });
const submit = () => screen.getByRole<HTMLButtonElement>("button", { name: "Issue invoice" });

describe("InvoiceDraftsView: issuing a replacement whose original is billed (T-2506)", () => {
  it("asks for the confirmation only after the API refuses for it, then resends with the flag", async () => {
    render(<InvoiceDraftsView />);
    await userEvent.click(screen.getAllByRole("button", { name: /^Issue DRAFT-/ })[0]!);
    expect(confirmBox()).toBeNull();
    await userEvent.click(submit());
    expect(mocks.issue.mock.calls[0]![0]).toEqual({ id: "d1", overrideReason: null, confirmReplacementBilling: undefined });

    const { onError } = mocks.issue.mock.calls[0]![1] as { onError: (error: unknown) => void };
    act(() => onError(new ApiError(400, ["Not eligible."], "INVOICE_NOT_ELIGIBLE")));
    expect(confirmBox()).toBeNull();
    act(() => onError(new ApiError(409, ["Already billed."], REPLACEMENT_ALREADY_BILLED)));
    expect(submit().disabled).toBe(true);
    await userEvent.click(confirmBox()!);
    await userEvent.click(submit());
    expect(mocks.issue.mock.calls[1]![0]).toMatchObject({ id: "d1", confirmReplacementBilling: true });
  });
});
