// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecruiterVendorCounts } from "./recruiter-vendor-counts";

const mocks = vi.hoisted(() => ({ role: "MANAGER", get: vi.fn() }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

afterEach(() => {
  cleanup();
  mocks.get.mockReset();
  mocks.role = "MANAGER";
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RecruiterVendorCounts />
    </QueryClientProvider>,
  );
}

const recruiter = (id: string, name: string) => ({ id, name, role: "RECRUITER", agencyId: "a" });

describe("RecruiterVendorCounts", () => {
  it("prints each recruiter's mapped vendor count and the unmapped number from the API", async () => {
    mocks.get.mockResolvedValue({
      response: { ok: true },
      data: {
        items: [
          { recruiter: recruiter("r1", "Deepa One"), vendorCount: 3 },
          { recruiter: recruiter("r2", "Deepa Two"), vendorCount: 1 },
        ],
        total: 9,
        unmappedCount: 4,
        page: 1,
        pageSize: 8,
      },
    });
    show();
    expect(await screen.findByText("Deepa One")).toBeTruthy();
    expect(screen.getByText("3 vendors")).toBeTruthy();
    expect(screen.getByText("1 vendor")).toBeTruthy();
    expect(screen.getByText(/Showing 2 of 9 recruiters/)).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
  });

  it("renders and asks for nothing for roles that do not map vendors", () => {
    for (const role of ["ACCOUNTS", "TL", "RECRUITER"]) {
      mocks.role = role;
      show();
      cleanup();
    }
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
