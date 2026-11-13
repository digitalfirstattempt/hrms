// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { PolicyPendingSheet } from "./policy-pending-sheet";
import type { Policy } from "./queries";

const h = vi.hoisted(() => ({ result: {} as Record<string, unknown>, calls: [] as Array<[string, number]> }));
vi.mock("./queries", () => ({
  usePolicyPending: (id: string, page: number) => {
    h.calls.push([id, page]);
    return h.result;
  },
}));

const policy = { id: "p1", title: "Leave policy", version: 3 } as unknown as Policy;

beforeEach(() => {
  installDomPolyfills();
  h.calls = [];
  h.result = { data: { items: [], page: 1, pageSize: 20, total: 0 }, isPending: false, error: null };
});
afterEach(cleanup);

describe("PolicyPendingSheet", () => {
  it("stays closed without a policy", () => {
    render(<PolicyPendingSheet policy={null} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the policy version and says when everyone has acknowledged", () => {
    render(<PolicyPendingSheet policy={policy} onOpenChange={vi.fn()} />);
    expect(screen.getByText("Leave policy, version 3")).toBeTruthy();
    expect(screen.getByText("Everyone has acknowledged")).toBeTruthy();
  });

  it("lists the people who still owe a tick with their role", () => {
    h.result = {
      data: { items: [{ id: "u1", name: "Deepa", role: "RECRUITER" }], page: 1, pageSize: 20, total: 1 },
      isPending: false,
      error: null,
    };
    render(<PolicyPendingSheet policy={policy} onOpenChange={vi.fn()} />);
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText("Recruiter")).toBeTruthy();
  });

  it("shows skeletons while loading", () => {
    h.result = { data: undefined, isPending: true, error: null };
    render(<PolicyPendingSheet policy={policy} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Everyone has acknowledged")).toBeNull();
  });

  it("shows the API's sentence on an error", () => {
    h.result = { data: undefined, isPending: false, error: new ApiError(500, ["Could not load."]) };
    render(<PolicyPendingSheet policy={policy} onOpenChange={vi.fn()} />);
    expect(screen.getByText(/Could not load/)).toBeTruthy();
  });

  it("pages through the list", async () => {
    const user = userEvent.setup();
    h.result = { data: { items: [{ id: "u1", name: "Deepa", role: "TL" }], page: 1, pageSize: 20, total: 50 }, isPending: false, error: null };
    render(<PolicyPendingSheet policy={policy} onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(h.calls.at(-1)).toEqual(["p1", 2]);
  });
});
