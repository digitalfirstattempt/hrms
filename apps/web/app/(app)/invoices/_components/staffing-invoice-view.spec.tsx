// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { apiOk, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { StaffingInvoiceView } from "./staffing-invoice-view";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", name: "Deepa Owner", role: "BOSS" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/invoices/staffing", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/patterns/page-header", () => ({ PageHeader: () => null }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

describe("StaffingInvoiceView client picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "Client",
    path: "/clients",
    row: (n) => ({ id: `c${n}`, name: `Deepa ${n}`, industry: "Retail", city: "Pune", status: "ACTIVE", approvalStatus: "APPROVED" }),
    show: () => renderWithQuery(<StaffingInvoiceView />),
    others: { "/invoices/staffing/sites": () => apiOk({ mode: "CONSOLIDATED", sites: [] }) },
  });
});
