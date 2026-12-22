// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ChannelsView } from "./channels-view";
import { LeadsView } from "./leads-view";

const mocks = vi.hoisted(() => ({ search: "", replace: vi.fn(), useLeads: vi.fn(), useLeadChannels: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/leads",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "BOSS" }) }));
vi.mock("@/lib/permissions", () => ({ useCan: () => false }));
vi.mock("./queries", () => ({ useLeads: mocks.useLeads, useLeadChannels: mocks.useLeadChannels }));
vi.mock("./lead-detail-sheet", () => ({ LeadDetailSheet: () => null }));
vi.mock("./lead-form-sheet", () => ({ LeadFormSheet: () => null }));
vi.mock("./lead-import-sheet", () => ({ LeadImportSheet: () => null }));
vi.mock("./assign-lead-sheet", () => ({ AssignLeadSheet: () => null }));

beforeEach(() => {
  installDomPolyfills();
  mocks.replace.mockReset();
  mocks.useLeads.mockReset();
  mocks.useLeads.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, error: null, isFetching: false });
});
afterEach(cleanup);

describe("a Sourcing channels row and the leads it opens (T-2508)", () => {
  it("links to the channel's leads of the same days the row counted", () => {
    const row = { source: "NAUKRI", leads: 13, candidates: 3, submissions: 1, joinings: 0, successPercent: 0 };
    mocks.search = "";
    mocks.useLeadChannels.mockReturnValue({ data: { from: "2026-12-01", to: "2026-12-22", items: [row], totals: row }, isPending: false, error: null, isFetching: false });
    render(<ChannelsView />);
    expect(screen.getByRole("link", { name: "Naukri" }).getAttribute("href")).toBe("/leads?source=NAUKRI&from=2026-12-01&to=2026-12-22");
  });

  it("reads the list for those days, says so, and Clear takes them off", async () => {
    mocks.search = "source=NAUKRI&from=2026-12-01&to=2026-12-22&page=2";
    render(<LeadsView />);
    expect(mocks.useLeads.mock.calls[0]?.[0]).toMatchObject({ source: "NAUKRI", createdFrom: "2026-12-01", createdTo: "2026-12-22" });
    expect(screen.getByText("Added 1 Dec 2026 to 22 Dec 2026")).toBeTruthy();
    expect(screen.getByText("No leads match these filters")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Clear/ }));
    expect(mocks.replace.mock.calls.at(-1)?.[0]).toBe("/leads?source=NAUKRI");
  });

  it("has no day filter for a bad range", () => {
    mocks.search = "from=2026-12-22&to=2026-12-01";
    render(<LeadsView />);
    const read = mocks.useLeads.mock.calls[0]?.[0] as { createdFrom?: string; createdTo?: string };
    expect(read.createdFrom).toBeUndefined();
    expect(read.createdTo).toBeUndefined();
    expect(screen.queryByText("Showing")).toBeNull();
  });
});
