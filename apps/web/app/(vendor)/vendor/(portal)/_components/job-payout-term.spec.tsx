// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/vendor-session", async (original) => ({ ...(await original<typeof import("@/lib/vendor-session")>()), useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

import { JobPayoutTerm } from "./job-payout-term";
import type { JobPayoutTerm as Term } from "./queries";

const term = (over: Partial<Term>): Term => ({
  kind: "FLAT_PER_JOINING",
  amountPaise: null,
  basisPoints: null,
  slabs: null,
  replacementDays: null,
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<JobPayoutTerm requirementId="r-1" title="Deepa's job" />, { wrapper: Wrap });
}

const ok = (data: Term | null, paymentDays: number | null = null) => get.mockResolvedValue({ data: { term: data, paymentDays }, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => get.mockResolvedValue({ error: { statusCode: status, message }, response: { ok: false, status } });

beforeEach(() => get.mockReset());
afterEach(cleanup);

describe("JobPayoutTerm (T-2412c)", () => {
  it("reads the job's own term by its id", async () => {
    ok(term({ amountPaise: 1_234_567 }));
    show();
    await screen.findByText("₹12,345.67 per joining");
    expect(get).toHaveBeenCalledWith("/vendor-portal/requirements/{id}/payout-term", { params: { path: { id: "r-1" } } });
    expect(screen.getByLabelText("Your payout for Deepa's job")).toBeTruthy();
  });

  it("shows a percent term as a share of the fee received", async () => {
    ok(term({ kind: "PERCENT_OF_REVENUE", basisPoints: 850 }));
    show();
    expect(await screen.findByText("8.5% of the fee received")).toBeTruthy();
  });

  it("shows each slab tier, lowest first", async () => {
    ok(term({ kind: "CLOSURE_SLAB", slabs: [{ fromJoinings: 5, amountPaise: 200_000 }, { fromJoinings: 1, amountPaise: 100_000 }] }));
    show();
    const items = await screen.findAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["From 1 joining: ₹1,000 each", "From 5 joinings: ₹2,000 each"]);
  });

  it("says the default terms apply when no term is set (`term: null`)", async () => {
    ok(null);
    show();
    expect(await screen.findByText(/No payout set for this job\. Your agreed payout terms with Kumar Staffing apply\./)).toBeTruthy();
  });

  it("says the default terms apply when the term lacks the field of its kind", async () => {
    ok(term({ kind: "FLAT_PER_JOINING", amountPaise: null }));
    show();
    expect(await screen.findByText(/No payout set for this job/)).toBeTruthy();
  });

  it.each([
    [60, "Payment 60 days"],
    [1, "Payment 1 day"],
    [0, "Payment 0 days"],
  ])("shows the vendor's payment days, %s, with a term and without one (T-2561)", async (days, text) => {
    ok(term({ amountPaise: 500_000 }), days);
    show();
    await screen.findByText("₹5,000 per joining");
    expect(screen.getByText(text)).toBeTruthy();
    cleanup();
    ok(null, days);
    show();
    await screen.findByText(/No payout set for this job/);
    expect(screen.getByText(text)).toBeTruthy();
    // The replacement days still need a term (D-22523 line 10).
    expect(screen.queryByText(/Replacement period/)).toBeNull();
  });

  it("shows no payment days when none are agreed or the read fails (T-2561)", async () => {
    ok(term({ amountPaise: 500_000 }), null);
    show();
    await screen.findByText("₹5,000 per joining");
    expect(screen.queryByText(/^Payment/)).toBeNull();
    cleanup();
    fail(404, "This requirement was not found.");
    show();
    await screen.findByText("This requirement was not found.");
    expect(screen.queryByText(/^Payment/)).toBeNull();
  });

  it("shows the job's replacement days under the payout (T-2491)", async () => {
    ok(term({ amountPaise: 500_000, replacementDays: 45 }));
    show();
    await screen.findByText("₹5,000 per joining");
    expect(screen.getByText("Replacement period: 45 days after joining")).toBeTruthy();
  });

  it("shows the replacement days even when the term lacks the field of its kind (T-2491)", async () => {
    ok(term({ kind: "PERCENT_OF_REVENUE", basisPoints: null, replacementDays: 1 }));
    show();
    await screen.findByText(/No payout set for this job/);
    expect(screen.getByText("Replacement period: 1 day after joining")).toBeTruthy();
  });

  it("shows zero replacement days as zero, not as none (T-2491)", async () => {
    ok(term({ amountPaise: 500_000, replacementDays: 0 }));
    show();
    expect(await screen.findByText("Replacement period: 0 days after joining")).toBeTruthy();
  });

  it("shows no replacement line when the job has none or no term is set (T-2491)", async () => {
    ok(term({ amountPaise: 500_000, replacementDays: null }));
    show();
    await screen.findByText("₹5,000 per joining");
    expect(screen.queryByText(/Replacement period/)).toBeNull();
    cleanup();
    ok(null);
    show();
    await screen.findByText(/No payout set for this job/);
    expect(screen.queryByText(/Replacement period/)).toBeNull();
  });

  it("shows the API's sentence on an error, never the default-terms line", async () => {
    fail(500, "Something broke.");
    show();
    expect(await screen.findByText("Something broke.")).toBeTruthy();
    expect(screen.queryByText(/No payout set/)).toBeNull();
  });

  it("treats a 404 (job no longer shared) as an error, not as no term", async () => {
    fail(404, "This requirement was not found.");
    show();
    expect(await screen.findByText("This requirement was not found.")).toBeTruthy();
    expect(screen.queryByText(/No payout set/)).toBeNull();
  });
});
