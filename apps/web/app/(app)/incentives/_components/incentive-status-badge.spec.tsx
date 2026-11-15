// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { INCENTIVE_STATUS_LABEL } from "@fa/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IncentiveStatusBadge } from "./incentive-status-badge";

vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

afterEach(cleanup);

describe("IncentiveStatusBadge", () => {
  it("shows On hold next to the status while a drop holds the incentive (T-1748, FLOW-048)", () => {
    render(<IncentiveStatusBadge status="PENDING" onHold />);
    expect(screen.getByText("On hold")).toBeTruthy();
    expect(screen.getByText(INCENTIVE_STATUS_LABEL.PENDING)).toBeTruthy();
  });

  it("shows only the status when it is not held", () => {
    render(<IncentiveStatusBadge status="APPROVED" />);
    expect(screen.queryByText("On hold")).toBeNull();
    expect(screen.getByText(INCENTIVE_STATUS_LABEL.APPROVED)).toBeTruthy();
  });
});
