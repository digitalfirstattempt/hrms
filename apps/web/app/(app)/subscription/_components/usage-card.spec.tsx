// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { UsageCard } from "./usage-card";

const hooks = vi.hoisted(() => ({ useSubscriptionUsage: vi.fn() }));
vi.mock("./queries", () => hooks);

const MB = 1024 * 1024;
const usage = (u: Partial<Record<"seats" | "branches" | "storageBytes" | "aiCalls" | "apiCalls", number>>, l: Partial<Record<"seats" | "branches" | "storageBytes" | "aiCalls" | "apiCalls", number | null>>) => ({
  usage: { seats: 1, branches: 1, storageBytes: 0, aiCalls: 0, apiCalls: 0, ...u },
  limits: { seats: null, branches: null, storageBytes: null, aiCalls: null, apiCalls: null, ...l },
});
const show = (data: unknown) => {
  hooks.useSubscriptionUsage.mockReturnValue({ data, error: null, refetch: vi.fn() });
  render(<UsageCard />);
};

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("UsageCard", () => {
  it("shows a skeleton while loading", () => {
    show(undefined);
    expect(screen.queryByText("Usage")).toBeNull();
  });

  it("shows the API's sentence with a retry on error", async () => {
    const refetch = vi.fn();
    hooks.useSubscriptionUsage.mockReturnValue({ data: undefined, error: new ApiError(500, ["Usage failed."]), refetch });
    render(<UsageCard />);
    expect(screen.getByText(/Usage failed\./)).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("prints no limit and draws no bar for an unlimited kind", () => {
    show(usage({ seats: 12 }, {}));
    expect(screen.getAllByText(/of no limit/).length).toBe(5);
    expect(screen.queryAllByRole("progressbar")).toHaveLength(0);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("draws a bar with the rounded percent, formats storage in MB and groups big numbers the Indian way", () => {
    show(usage({ seats: 3, storageBytes: 100 * MB, apiCalls: 1234567 }, { seats: 10, storageBytes: 1000 * MB, apiCalls: 10000000 }));
    expect(screen.getByRole("progressbar", { name: "Seats" }).getAttribute("aria-valuenow")).toBe("30");
    expect(screen.getByRole("progressbar", { name: "Storage" }).getAttribute("aria-valuenow")).toBe("10");
    expect(screen.getByText("3 of 10")).toBeTruthy();
    expect(screen.getByText("12,34,567 of 1,00,00,000")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("warns at 80 percent with the softer style and at the cap with the destructive one", () => {
    show(usage({ seats: 8, branches: 2 }, { seats: 10, branches: 2 }));
    const notes = screen.getByRole("status").querySelectorAll("p");
    expect(notes).toHaveLength(2);
    expect(notes[0].textContent).toMatch(/Seats: 8 of 10 used \(80 percent or more\)/);
    expect(notes[0].className).not.toMatch(/destructive/);
    expect(notes[1].textContent).toMatch(/limit of 2 is reached/);
    expect(notes[1].className).toMatch(/destructive/);
  });

  it("treats a limit of zero as full", () => {
    show(usage({ aiCalls: 0 }, { aiCalls: 0 }));
    expect(screen.getByRole("progressbar", { name: /AI/ }).getAttribute("aria-valuenow")).toBe("100");
    expect(screen.getByRole("status").textContent).toMatch(/reached/);
  });

  it("caps the bar at 100 when use is over the limit", () => {
    show(usage({ seats: 15 }, { seats: 10 }));
    expect(screen.getByRole("progressbar", { name: "Seats" }).getAttribute("aria-valuenow")).toBe("100");
  });
});
