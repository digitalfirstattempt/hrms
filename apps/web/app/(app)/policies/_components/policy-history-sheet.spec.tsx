// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PolicyHistorySheet } from "./policy-history-sheet";
import type { Policy } from "./queries";

const h = vi.hoisted(() => ({ result: {} as Record<string, unknown>, calls: [] as Array<[string, number]> }));
vi.mock("./queries", () => ({
  usePolicyChanges: (id: string, page: number) => {
    h.calls.push([id, page]);
    return h.result;
  },
}));

const policy = { id: "p1", title: "Leave policy", version: 2 } as unknown as Policy;
const change = (over: Record<string, unknown>) => ({
  id: "c1",
  toVersion: 1,
  fromVersion: null,
  title: "Leave policy",
  body: "Twelve days.",
  createdAt: "2026-11-12T19:00:00.000Z",
  changedBy: { name: "Deepa", role: "BOSS" },
  ...over,
});

beforeEach(() => {
  installDomPolyfills();
  h.calls = [];
  h.result = { data: { items: [], page: 1, pageSize: 20, total: 0 }, isPending: false, error: null };
});
afterEach(cleanup);

describe("PolicyHistorySheet", () => {
  it("stays closed without a policy", () => {
    render(<PolicyHistorySheet policy={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists each version, who published it and when in India time", () => {
    h.result = {
      data: {
        items: [change({ id: "c2", toVersion: 2, fromVersion: 1, body: "Fifteen days." }), change({})],
        page: 1,
        pageSize: 20,
        total: 2,
      },
      isPending: false,
      error: null,
    };
    render(<PolicyHistorySheet policy={policy} onOpenChange={vi.fn()} />);
    expect(screen.getByText("Leave policy", { selector: "[data-slot=sheet-description]" })).toBeTruthy();
    expect(screen.getByText("Version 2 · revised from version 1")).toBeTruthy();
    expect(screen.getByText("Version 1 · published")).toBeTruthy();
    expect(screen.getAllByText(/Deepa · Owner · 13 Nov 2026/)).toHaveLength(2);
    expect(screen.getByText("Fifteen days.")).toBeTruthy();
  });

  it("shows skeletons while loading", () => {
    h.result = { data: undefined, isPending: true, error: null };
    render(<PolicyHistorySheet policy={policy} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the API's sentence when the log is refused", () => {
    h.result = { data: undefined, isPending: false, error: new ApiError(403, ["Only managers see history."]) };
    render(<PolicyHistorySheet policy={policy} onOpenChange={vi.fn()} />);
    expect(screen.getByText("Only managers see history.")).toBeTruthy();
  });

  it("asks for the next page", async () => {
    const user = userEvent.setup();
    h.result = { data: { items: [change({})], page: 1, pageSize: 20, total: 45 }, isPending: false, error: null };
    render(<PolicyHistorySheet policy={policy} onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.calls.at(-1)).toEqual(["p1", 2]);
  });
});
