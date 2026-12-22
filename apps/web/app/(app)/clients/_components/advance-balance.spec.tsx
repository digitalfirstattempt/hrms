// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdvanceBalance } from "./advance-balance";

const mocks = vi.hoisted(() => ({ query: {} as { data?: unknown; error?: unknown; isPending: boolean } }));
vi.mock("../../invoices/_components/queries", () => ({ useDeposits: () => mocks.query }));
afterEach(cleanup);

const held = { items: [{ id: "d1", title: "Advance for hiring", receivedOn: "2026-12-01", balancePaise: 50_000, heldPaise: 50_000, autoOffset: false }], heldPaise: 50_000 };

describe("AdvanceBalance on a placement client (T-2508)", () => {
  it("shows an advance that is held", () => {
    mocks.query = { data: held, isPending: false };
    render(<AdvanceBalance clientId="c1" hideEmpty />);
    expect(screen.getByRole("region", { name: "Advance balance" }).textContent).toContain("₹500");
  });

  it("stays hidden with none held or while it loads, but not on a staffing client", () => {
    mocks.query = { data: { items: [], heldPaise: 0 }, isPending: false };
    render(<AdvanceBalance clientId="c1" hideEmpty />);
    expect(screen.queryByRole("region")).toBeNull();
    render(<AdvanceBalance clientId="c1" />);
    expect(screen.getByText(/No advance held/)).toBeTruthy();
    cleanup();
    mocks.query = { isPending: true };
    render(<AdvanceBalance clientId="c1" hideEmpty />);
    expect(screen.queryByRole("region")).toBeNull();
  });
});
