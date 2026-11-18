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

describe("ReceivablePayable", () => {
  it.each(["ACCOUNTS", "BOSS"])("shows the overview's two totals to %s, each linking to its list", async (role) => {
    mocks.role = role;
    mocks.get.mockResolvedValue({ response: { ok: true }, data: { clientOutstandingPaise: 1_180_000, vendorPayoutsDuePaise: 5_000_000, totalPendingPaise: 6_180_000 } });
    show();
    expect(await screen.findByText(formatPaise(1_180_000))).toBeTruthy();
    expect(screen.getByText(formatPaise(5_000_000))).toBeTruthy();
    expect(mocks.get).toHaveBeenCalledWith("/payments/overview");
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/payments?tab=outstanding", "/payments?tab=vendors"]);
  });

  it.each(["MANAGER", "TL", "RECRUITER"])("renders and asks for nothing for %s", (role) => {
    mocks.role = role;
    show();
    expect(screen.queryByText("Receivable and payable")).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
