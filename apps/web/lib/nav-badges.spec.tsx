// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { navForRole, type NavItem, type Role } from "@fa/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPLICATIONS_SLUG, badgeLabel, badgeText, badgeTotal, CHAT_SLUG, PARTNER_APPLICATIONS_SLUG, toNavBadges, useNavBadges,
} from "./nav-badges";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  totals: {} as Record<string, number | undefined>,
}));
vi.mock("@/lib/api/client", () => ({ api: { GET: mocks.get } }));

const item = (slug: string, children?: NavItem[]): NavItem => ({ slug, title: slug, icon: "Settings", purpose: "Test.", ...(children ? { children } : {}) });
const itemsFor = (role: Role): NavItem[] => {
  const nav = navForRole(role);
  return [...nav.sections.flatMap((s) => s.items), ...nav.footer];
};

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  mocks.get.mockReset();
  mocks.totals = { "/chat/unread": 0, "/job-applications": 0, "/submissions": 0, "/partner-candidates": 0 };
  mocks.get.mockImplementation(async (path: string) => ({ data: { total: mocks.totals[path], items: [] }, error: undefined, response: { ok: true, status: 200 } }));
});
afterEach(cleanup);

describe("badgeText", () => {
  it("prints the count, and 99+ above 99", () => {
    expect(badgeText(1)).toBe("1");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
  });
});

describe("badgeLabel", () => {
  it("says what the count is for each entry that has one", () => {
    expect(badgeLabel(CHAT_SLUG, 3)).toBe("3 unread chat messages");
    expect(badgeLabel(APPLICATIONS_SLUG, 4)).toBe("4 applications waiting");
    expect(badgeLabel(PARTNER_APPLICATIONS_SLUG, 5)).toBe("5 partner applications not called yet");
    expect(badgeLabel("other", 6)).toBe("6 waiting");
  });
});

describe("toNavBadges", () => {
  it("keeps positive counts and leaves out zero, unknown and broken ones", () => {
    expect(toNavBadges({ a: 2, b: 0, c: undefined, d: -1, e: 1.5, f: Number.NaN })).toEqual({ a: 2 });
    expect(toNavBadges({})).toEqual({});
  });
});

describe("badgeTotal", () => {
  it("adds the counts of the entries and of their children", () => {
    const items = [item("a"), item("b", [item("b"), item("b/x")]), item("c")];
    expect(badgeTotal(items, { a: 1, "b/x": 4, c: 10, elsewhere: 100 })).toBe(15);
  });

  it("counts a module once though its first child repeats its slug", () => {
    expect(badgeTotal([item("b", [item("b"), item("b/x")])], { b: 3 })).toBe(3);
    expect(badgeTotal([item("b", [item("b"), item("b/x")])], { b: 3, "b/x": 2 })).toBe(5);
  });

  it("is zero for no entries or no counts", () => {
    expect(badgeTotal([], { a: 1 })).toBe(0);
    expect(badgeTotal([item("a")], {})).toBe(0);
  });
});

describe("useNavBadges", () => {
  const calls = () => mocks.get.mock.calls.map(([path, init]) => [path, init?.params?.query]);

  it("asks for a one-row page of unviewed applications and of vendor submissions and candidates with no job nobody has called yet, summed (T-2530, T-2543)", async () => {
    mocks.totals = { "/chat/unread": 2, "/job-applications": 7, "/submissions": 3, "/partner-candidates": 2 };
    const { result } = renderHook(() => useNavBadges(itemsFor("RECRUITER")), { wrapper });
    await waitFor(() => expect(result.current).toEqual({ chat: 2, "candidates/applications": 7, "candidates/partner-applications": 5 }));
    expect(calls()).toEqual(expect.arrayContaining([
      ["/chat/unread", undefined],
      ["/job-applications", { unviewed: true, pageSize: 1 }],
      ["/submissions", { origin: "VENDOR", callStatus: "none", pageSize: 1 }],
      ["/partner-candidates", { callStatus: "none", pageSize: 1 }],
    ]));
  });

  it.each(["BOSS", "MANAGER", "TL", "RECRUITER"] as const)("reads every count for %s", async (role) => {
    renderHook(() => useNavBadges(itemsFor(role)), { wrapper });
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(4));
  });

  it("never asks for the inbox counts for Accounts, whose nav has no Applications", async () => {
    mocks.totals = { "/chat/unread": 1, "/job-applications": 9, "/submissions": 9, "/partner-candidates": 9 };
    const { result } = renderHook(() => useNavBadges(itemsFor("ACCOUNTS")), { wrapper });
    await waitFor(() => expect(result.current).toEqual({ chat: 1 }));
    expect(calls().map(([path]) => path)).toEqual(["/chat/unread"]);
  });

  it("leaves out a count of zero and a count not loaded yet", async () => {
    mocks.totals = { "/chat/unread": 0, "/job-applications": 0, "/submissions": 4 };
    const { result } = renderHook(() => useNavBadges(itemsFor("TL")), { wrapper });
    expect(result.current).toEqual({});
    await waitFor(() => expect(result.current).toEqual({ "candidates/partner-applications": 4 }));
  });

  it("counts the candidates with no job when no submission waits (T-2543)", async () => {
    mocks.totals = { "/chat/unread": 0, "/job-applications": 0, "/submissions": 0, "/partner-candidates": 6 };
    const { result } = renderHook(() => useNavBadges(itemsFor("MANAGER")), { wrapper });
    await waitFor(() => expect(result.current).toEqual({ "candidates/partner-applications": 6 }));
  });

  it("shows no count for a request the API refuses", async () => {
    mocks.get.mockImplementation(async (path: string) =>
      path === "/job-applications"
        ? { data: undefined, error: { message: "Forbidden", statusCode: 403 }, response: { ok: false, status: 403 } }
        : { data: { total: 5, items: [] }, error: undefined, response: { ok: true, status: 200 } },
    );
    const { result } = renderHook(() => useNavBadges(itemsFor("TL")), { wrapper });
    await waitFor(() => expect(result.current).toEqual({ chat: 5, "candidates/partner-applications": 10 }));
  });
});
