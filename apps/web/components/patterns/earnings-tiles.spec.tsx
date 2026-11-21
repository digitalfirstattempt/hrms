// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EarningsTiles } from "./earnings-tiles";

afterEach(cleanup);

describe("EarningsTiles (T-2304)", () => {
  it("shows the Adjusted tile with a signed figure beside the five buckets", () => {
    render(<EarningsTiles summary={{ expectedPaise: 100, duePaise: 0, overduePaise: 0, heldPaise: 0, receivedPaise: 0, adjustedPaise: -50000, asOf: "2026-11-20" }} />);
    for (const label of ["Expected", "Due", "Overdue", "Held", "Received", "Adjusted"]) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText(/500/)).toBeTruthy();
  });
});
