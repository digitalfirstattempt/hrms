// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PartnerSummary } from "./partner-summary";

const mocks = vi.hoisted(() => ({ role: "BOSS", get: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

afterEach(() => {
  cleanup();
  mocks.get.mockReset();
  mocks.role = "BOSS";
});

const cols = (...keys: string[]) => keys.map((key) => ({ key }));
const VENDORS = {
  columns: cols("vendor", "supplied", "placed", "success", "interviews", "joinings"),
  items: [{ id: "v1", cells: ["Deepa Staffing", 4, 2, 50, 3, 7] }],
  total: 9,
};
const RECRUITERS = {
  columns: cols("recruiter", "joinings", "success"),
  items: [
    { id: "r9", cells: ["Deepa Rao", 5, 25] },
    { id: "others", cells: ["Others", 18, 37.5] },
  ],
  total: 1,
};

function show(recruiters: typeof RECRUITERS = RECRUITERS) {
  mocks.get.mockImplementation((path: string, init: { params: { path?: { kind: string } } }) =>
    Promise.resolve({
      response: { ok: true },
      data:
        path === "/reports/workload"
          ? { items: [{ id: "r9", openJobs: 6, activeCandidates: 11 }] }
          : init.params.path?.kind === "VENDOR"
            ? VENDORS
            : recruiters,
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PartnerSummary />
    </QueryClientProvider>,
  );
}

describe("PartnerSummary (T-2508)", () => {
  it("prints the vendor report's placed and success, says how many vendors are shown and opens that report", async () => {
    show();
    expect(await screen.findByText("Deepa Staffing")).toBeTruthy();
    for (const text of ["Supplied 4", "Placed 2", "Success 50.0%", "Interviews 3", "Joinings 7"]) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText(/^Showing 1 of 9 vendors, most joinings first\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open vendor report" }).getAttribute("href")).toBe("/reports?report=VENDOR");
    expect(screen.getByRole("link", { name: "Open recruiter report" }).getAttribute("href")).toBe("/reports?report=RECRUITER");
  });

  it("asks for the most joinings first and for the load of exactly the recruiters shown, never the Others row", async () => {
    show();
    const row = (await screen.findByText("Deepa Rao")).closest("li") as HTMLElement;
    expect(within(row).getByText("Open jobs 6")).toBeTruthy();
    expect(within(row).getByText("Candidates 11")).toBeTruthy();
    expect(screen.queryByText("Others")).toBeNull();
    expect(mocks.get).toHaveBeenCalledWith("/reports/{kind}", { params: { path: { kind: "RECRUITER" }, query: { sort: "joinings", page: 1, pageSize: 5 } } });
    expect(mocks.get).toHaveBeenCalledWith("/reports/workload", { params: { query: { userIds: ["r9"], page: 1, pageSize: 5 } } });
  });

  it("says there are no recruiters, without asking for their load, when only the Others row comes back", async () => {
    show({ ...RECRUITERS, items: [{ id: "others", cells: ["Others", 18, 37.5] }], total: 0 });
    expect(await screen.findByText("No recruiters in your scope yet.")).toBeTruthy();
    expect(mocks.get.mock.calls.map(([path]) => path as string)).not.toContain("/reports/workload");
  });

  it("asks for no vendors as a Team Lead", async () => {
    mocks.role = "TL";
    show();
    expect(await screen.findByText("Deepa Rao")).toBeTruthy();
    expect(screen.queryByText("Vendors")).toBeNull();
  });
});
