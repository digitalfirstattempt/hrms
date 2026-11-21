// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatPaise } from "@/lib/money";
import { ReceivablePayable } from "./receivable-payable";

const mocks = vi.hoisted(() => ({ role: "ACCOUNTS", get: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

afterEach(() => {
  cleanup();
  mocks.get.mockReset();
  mocks.role = "ACCOUNTS";
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReceivablePayable />
    </QueryClientProvider>,
  );
}

const OVERVIEW = {
  clientOutstandingPaise: 1_180_000,
  clientPartialPaise: 300_000,
  clientOverduePaise: 400_000,
  clientReceivedPaise: 2_200_000,
  vendorPayoutsDuePaise: 5_000_000,
  totalPendingPaise: 6_180_000,
  payoutPendingApprovalCount: 3,
  payoutDueCount: 4,
  payoutOverdueCount: 5,
  payoutReleasedCount: 6,
};

describe("ReceivablePayable", () => {
  it.each(["ACCOUNTS", "BOSS", "MANAGER"])("shows the two totals and the four payout counts to %s, each linking to its list", async (role) => {
    mocks.role = role;
    mocks.get.mockResolvedValue({ response: { ok: true }, data: OVERVIEW });
    show();
    expect(await screen.findByText(formatPaise(1_180_000))).toBeTruthy();
    expect(screen.getByText(formatPaise(5_000_000))).toBeTruthy();
    expect(screen.getByText("Received from clients").closest("a")?.textContent).toContain(formatPaise(2_200_000));
    expect(screen.getByText("Part paid by clients").closest("a")?.textContent).toContain(formatPaise(300_000));
    expect(screen.getByText("Overdue from clients").closest("a")?.textContent).toContain(formatPaise(400_000));
    expect(screen.getByText("Payouts pending approval").closest("a")?.textContent).toContain("3");
    expect(screen.getByText("Payouts due").closest("a")?.textContent).toContain("4");
    expect(screen.getByText("Payouts overdue").closest("a")?.textContent).toContain("5");
    expect(screen.getByText("Payouts released").closest("a")?.textContent).toContain("6");
    expect(mocks.get).toHaveBeenCalledWith("/payments/overview");
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual([
      "/payments?tab=outstanding",
      "/payments?tab=vendors",
      "/payments",
      "/payments?tab=outstanding",
      "/payments?tab=outstanding",
      "/payments?tab=vendors&bucket=PENDING_APPROVAL",
      "/payments?tab=vendors&bucket=DUE",
      "/payments?tab=vendors&bucket=OVERDUE",
      "/payments?tab=vendors&bucket=RELEASED",
    ]);
  });

  it.each(["TL", "RECRUITER"])("renders and asks for nothing for %s", (role) => {
    mocks.role = role;
    show();
    expect(screen.queryByText("Receivable and payable")).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
