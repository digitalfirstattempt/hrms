// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeavePolicySection } from "./leave-policy-section";

vi.mock("./weekly-offs-card", () => ({ WeeklyOffsCard: () => <div data-testid="card">weekly offs</div> }));
vi.mock("./weekly-off-overrides-card", () => ({ WeeklyOffOverridesCard: () => <div data-testid="card">own weekly offs</div> }));
vi.mock("./leave-types-card", () => ({ LeaveTypesCard: () => <div data-testid="card">leave types</div> }));
vi.mock("./holidays-card", () => ({ HolidaysCard: () => <div data-testid="card">holidays</div> }));
vi.mock("./leave-policy-log-card", () => ({ LeavePolicyLogCard: () => <div data-testid="card">change log</div> }));

afterEach(cleanup);

describe("LeavePolicySection", () => {
  it("is a labelled section with the five cards, the change log last", () => {
    render(<LeavePolicySection />);
    expect(screen.getByRole("region", { name: "Leave policy" })).toBeTruthy();
    expect(screen.getAllByTestId("card").map((c) => c.textContent)).toEqual(["weekly offs", "own weekly offs", "leave types", "holidays", "change log"]);
  });
});
