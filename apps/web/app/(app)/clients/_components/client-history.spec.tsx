// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ClientHistory } from "./client-history";
import type { ClientChange } from "./queries";

const mocks = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./queries", () => ({
  useClientChanges: () => ({ data: { items: mocks.items, total: mocks.items.length, page: 1, pageSize: 20 }, isPending: false, error: null }),
}));

const manager = { id: "m1", name: "Deepa" };
const change = (over: Partial<ClientChange>) =>
  ({
    id: "ch1",
    fromManager: manager,
    toManager: manager,
    fromStatus: "ON_HOLD",
    toStatus: "ON_HOLD",
    fromContractStartsOn: null,
    toContractStartsOn: null,
    fromContractEndsOn: null,
    toContractEndsOn: null,
    changedBy: manager,
    createdAt: "2026-11-25T06:00:00.000Z",
    ...over,
  }) as ClientChange;

beforeEach(() => {
  installDomPolyfills();
  mocks.items = [];
});
afterEach(cleanup);

describe("ClientHistory status line (T-2347a)", () => {
  it("reads an approval as 'On hold to Active', the old status once", () => {
    mocks.items = [change({ fromStatus: "ON_HOLD", toStatus: "ACTIVE" })];
    render(<ClientHistory clientId="c1" />);
    const line = screen.getByText("Status").parentElement;
    expect(line?.textContent?.replace("→", "").replace(/\s+/g, " ").trim()).toBe("StatusOn hold to Active");
    expect(screen.queryByText(/On hold to On hold/)).toBeNull();
    expect(screen.getAllByText("On hold")).toHaveLength(1);
  });

  it("shows no Status line on a manager-only change", () => {
    mocks.items = [change({ toManager: { id: "m2", name: "Deepa K" } })];
    render(<ClientHistory clientId="c1" />);
    expect(screen.queryByText("Status")).toBeNull();
    expect(screen.getByText("Manager")).toBeTruthy();
  });
});
