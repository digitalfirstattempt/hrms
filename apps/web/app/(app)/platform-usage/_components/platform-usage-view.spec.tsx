// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PlatformUsageView } from "./platform-usage-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/platform-usage", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({
  useCurrentUser: () => ({ id: "u1", role: "BOSS", agencyId: "00000000-0000-4000-8000-000000000001", platformAdmin: true }),
}));
vi.mock("./queries", () => ({ usePlatformUsage: () => ({ data: undefined, error: null }), usePlatformAgencyUsage: vi.fn() }));
afterEach(cleanup);

it("holds the wide table in a column that can shrink, so the page does not scroll sideways at 1024px (T-2508)", () => {
  render(<PlatformUsageView />);
  expect(screen.getByText(/Customer agencies only/).parentElement?.className).toContain("grid-cols-[minmax(0,1fr)]");
});
