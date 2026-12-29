// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { InquiryFormSheet } from "./prospect-forms";
import { ProspectsView } from "./prospects-view";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", name: "Deepa Owner", role: "BOSS" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => "/clients/prospects", useSearchParams: () => new URLSearchParams("tab=routing") }));
vi.mock("@/components/patterns/page-header", () => ({ PageHeader: () => null }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

describe("Log inquiry client picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "About an existing client",
    path: "/clients",
    row: (n) => ({ id: `c${n}`, name: `Deepa ${n}`, industry: "Retail", city: "Pune", status: "ACTIVE", approvalStatus: "APPROVED" }),
    show: () => renderWithQuery(<InquiryFormSheet open onOpenChange={vi.fn()} />),
  });
});

describe("Client routing pickers (T-2444b)", () => {
  const show = () => renderWithQuery(<ProspectsView />, { open: false });
  itPagesAndSearches(api.GET, { label: "Client", path: "/clients", row: (n) => ({ id: `c${n}`, name: `Deepa ${n}`, industry: "Retail", city: "Pune", status: "ACTIVE", approvalStatus: "APPROVED" }), show });
  itPagesAndSearches(api.GET, { label: "Handled by", path: "/employees", row: (n) => ({ id: `u${n}`, name: `Deepa ${n}`, role: "MANAGER" }), show });
});
