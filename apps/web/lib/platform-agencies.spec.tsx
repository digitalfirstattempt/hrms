// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useApproveAgencyRegistration } from "@/app/(app)/agency-registrations/_components/queries";
import { useIssuePlatformInvoice } from "@/app/(app)/platform-billing/_components/queries";
import { usePlatformAccessStep, useRenewSubscription } from "@/app/(app)/subscription/_components/queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const SCREENS = [["agency-registrations", "list"], ["subscription", "platform", 1, ""], ["plan-billing", "summary"], ["usage-analytics"], ["platform-dashboard"], ["platform-usage", "list"], ["platform-billing", "agencies"]];

/** The counts on these pages must agree after a change on any of them (T-2507). */
describe("a write to an agency refreshes every page that shows agencies", () => {
  it.each([
    ["approving a request", () => useApproveAgencyRegistration("r1"), undefined],
    ["issuing an invoice", () => useIssuePlatformInvoice(), "a1"],
    ["suspending an agency", () => usePlatformAccessStep(), { agencyId: "a1", step: "suspend", text: "Unpaid" }],
    ["renewing the own plan", () => useRenewSubscription(), undefined],
  ] as [string, () => { mutate: (v: never) => void; isSuccess: boolean }, unknown][])("%s", async (_name, hook, input) => {
    api.POST.mockResolvedValue({ data: {}, response: { ok: true, status: 200 } });
    const client = new QueryClient();
    for (const key of SCREENS) client.setQueryData(key, {});
    const { result } = renderHook(hook, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
    result.current.mutate(input as never);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    for (const key of SCREENS) expect(client.getQueryState(key)?.isInvalidated, key.join("/")).toBe(true);
  });
});
