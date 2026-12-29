// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FollowUpsView } from "./follow-ups-view";

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/follow-ups",
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
const useFollowUps = vi.hoisted(() => vi.fn());
vi.mock("./queries", async (load) => ({ ...(await load<object>()), useFollowUps, useSetFollowUpDone: () => ({ mutate: vi.fn(), isPending: false }) }));

beforeEach(() => {
  useFollowUps.mockReturnValue({ data: { items: [], total: 0, page: 1, pageSize: 20 }, isPending: false, isFetching: false, error: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("FollowUpsView: due window (T-2507)", () => {
  it.each([
    ["due=DUE", "DUE", "Due now"],
    ["", "TODAY", "Today"],
    ["due=NOPE", "TODAY", "Today"],
  ])("reads %j as %s", (search, due, tab) => {
    nav.search = search;
    render(<FollowUpsView />);
    expect(JSON.stringify(useFollowUps.mock.lastCall)).toContain(`"${due}"`);
    expect(screen.getByRole("tab", { name: tab }).getAttribute("aria-selected")).toBe("true");
  });
});
