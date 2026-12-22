// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VendorFunnel } from "./vendor-funnel";

const mocks = vi.hoisted(() => ({ role: "MANAGER", get: vi.fn() }));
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
      <VendorFunnel />
    </QueryClientProvider>,
  );
}

const row = { id: "v1", name: "Deepa Staffing", jobsShared: 4, jobsAccepted: 2, supplied: 9, submitted: 6, shortlisted: 3, selected: 2, placed: 1, successPercent: 11.1 };

describe("VendorFunnel", () => {
  it("prints the jobs shared and accepted and the funnel from the performance row", async () => {
    mocks.get.mockResolvedValue({ response: { ok: true }, data: { items: [row], total: 1, page: 1, pageSize: 5 } });
    show();
    expect(await screen.findByText("Deepa Staffing")).toBeTruthy();
    for (const text of ["Jobs shared 4", "Accepted 2", "Supplied 9", "Submitted 6", "Shortlisted 3", "Ever selected 2", "Placed 1", "Success 11.1%"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(mocks.get).toHaveBeenCalledWith("/vendors/performance", { params: { query: { sort: "-supplied", page: 1, pageSize: 5 } } });
  });

  it("says so when there are no vendors", async () => {
    mocks.get.mockResolvedValue({ response: { ok: true }, data: { items: [], total: 0, page: 1, pageSize: 5 } });
    show();
    expect(await screen.findByText("No vendors yet.")).toBeTruthy();
  });

  it("renders and asks for nothing for roles that do not share jobs with vendors", () => {
    for (const role of ["ACCOUNTS", "TL", "RECRUITER"]) {
      mocks.role = role;
      show();
      cleanup();
    }
    expect(mocks.get).not.toHaveBeenCalled();
  });
});
