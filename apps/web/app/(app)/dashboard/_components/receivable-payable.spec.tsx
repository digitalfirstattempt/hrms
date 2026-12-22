// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatPaise } from "@/lib/money";
import { ReceivablePayable } from "./receivable-payable";

const mocks = vi.hoisted(() => ({ role: "ACCOUNTS", get: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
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
  clientPendingCount: 7,
  clientPendingPaise: 480_000,
  clientPartialCount: 2,
  clientPartialPaise: 300_000,
  clientPaidCount: 9,
  clientPaidPaise: 2_200_000,
  clientOverdueCount: 1,
  clientOverduePaise: 400_000,
  clientReceivedPaise: 2_200_000,
  clientPaymentCount: 11,
  clientPaymentPaise: 1_900_000,
  vendorPayoutsDuePaise: 5_000_000,
  totalPendingPaise: 6_180_000,
  payoutUnpaidCount: 17,
  payoutPendingApprovalCount: 3,
  payoutExpectedCount: 7,
  payoutDueCount: 4,
  payoutOverdueCount: 5,
  payoutHeldCount: 1,
  payoutReleasedCount: 6,
};

describe("ReceivablePayable", () => {
  it.each(["ACCOUNTS", "BOSS", "MANAGER"])("shows the two totals and the payout counts to %s, each linking to its list", async (role) => {
    mocks.role = role;
    mocks.get.mockResolvedValue({ response: { ok: true }, data: OVERVIEW });
    show();
    expect(await screen.findByText(formatPaise(1_180_000))).toBeTruthy();
    expect(screen.getByText(formatPaise(5_000_000))).toBeTruthy();
    const card = (label: string) => screen.getByText(label).closest("a")?.textContent ?? "";
    expect(card("Pending from clients")).toContain(`7 invoices · ${formatPaise(480_000)}`);
    expect(card("Part paid by clients")).toContain(`2 invoices · ${formatPaise(300_000)}`);
    expect(card("Received from clients")).toContain(`11 payments · ${formatPaise(1_900_000)}`);
    expect(card("Overdue from clients")).toContain(`1 invoice · ${formatPaise(400_000)}`);
    expect(screen.getByText("Payouts not approved yet").closest("a")?.textContent).toContain("3");
    // The four standings add up to the unpaid payouts of the Payable card (T-2508).
    expect(card("Payable to vendors")).toContain("17 payouts not paid in full");
    expect(card("Payouts expected")).toContain("7");
    expect(card("Payouts on hold")).toContain("1");
    expect(screen.getByText("Payouts due").closest("a")?.textContent).toContain("4");
    expect(screen.getByText("Payouts overdue").closest("a")?.textContent).toContain("5");
    expect(screen.getByText("Payouts paid").closest("a")?.textContent).toContain("6");
    expect(mocks.get).toHaveBeenCalledWith("/payments/overview");
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual([
      "/payments?tab=outstanding",
      // Its count is the unpaid payouts, so the list it opens leaves the paid ones out (T-2508).
      "/payments?tab=vendors&status=DUE",
      "/payments?tab=outstanding&standing=OPEN",
      "/payments?tab=outstanding&standing=PART_PAID",
      "/payments",
      "/payments?tab=outstanding&standing=OVERDUE",
      "/payments?tab=vendors&bucket=EXPECTED",
      "/payments?tab=vendors&bucket=DUE",
      "/payments?tab=vendors&bucket=OVERDUE",
      "/payments?tab=vendors&bucket=HELD",
      "/payments?tab=vendors&bucket=PENDING_APPROVAL",
      "/payments?tab=vendors&bucket=RELEASED",
    ]);
  });

  it("reflows the tiles by the card's own width, never four across by viewport (T-2417)", async () => {
    mocks.get.mockResolvedValue({ response: { ok: true }, data: OVERVIEW });
    show();
    await screen.findByText(formatPaise(1_180_000));
    const grid = (label: string) => screen.getByText(label).closest("a")?.parentElement;
    const totals = grid("Receivable from clients");
    const clients = grid("Pending from clients");
    const payouts = grid("Payouts due");
    expect(totals?.className).toContain("@sm:grid-cols-2");
    for (const row of [clients, payouts]) {
      expect(row?.className).toContain("@sm:grid-cols-2");
      expect(row?.className).toContain("@4xl:grid-cols-4");
      expect(row?.className).not.toMatch(/(^|\s)(sm|md|lg|xl):grid-cols/);
      expect(row?.parentElement?.className).toContain("@container");
    }
    expect(totals?.parentElement).toBe(clients?.parentElement);
  });

  it("shows a crore amount and a zero in full, as text the tile can wrap (T-2417)", async () => {
    mocks.get.mockResolvedValue({
      response: { ok: true },
      data: { ...OVERVIEW, clientPendingCount: 1, clientPendingPaise: 1_000_000_000, clientPartialCount: 0, clientPartialPaise: 0 },
    });
    show();
    const card = (label: string) => screen.getByText(label).closest("a")?.textContent ?? "";
    await screen.findByText(formatPaise(1_180_000));
    expect(card("Pending from clients")).toContain(`1 invoice · ${formatPaise(1_000_000_000)}`);
    expect(card("Part paid by clients")).toContain(`0 invoices · ${formatPaise(0)}`);
  });

  it.each(["TL", "RECRUITER"])("renders and asks for nothing for %s", (role) => {
    mocks.role = role;
    show();
    expect(screen.queryByText("Receivable and payable")).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
