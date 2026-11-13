// @vitest-environment jsdom
import { VENDOR_TICKET_STATUS_LABEL } from "@fa/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TicketSteps } from "./ticket-steps";

afterEach(cleanup);

describe("TicketSteps", () => {
  it("calls the vendor's opening step Raised and names the vendor", () => {
    render(<TicketSteps steps={[{ id: "1", toStatus: "OPEN", note: "Payout missing", at: "2026-10-09T10:00:00.000Z", byVendor: true }]} />);
    expect(screen.getByText("Raised")).toBeTruthy();
    expect(screen.getByText("Payout missing")).toBeTruthy();
    expect(screen.getByText(/^Vendor · /)).toBeTruthy();
  });

  it("labels other steps with the status and names the staff member", () => {
    render(<TicketSteps steps={[{ id: "2", toStatus: "OPEN", note: null, at: "2026-10-09T10:00:00.000Z", byVendor: false, by: { name: "Deepa" } }]} />);
    expect(screen.getByText(VENDOR_TICKET_STATUS_LABEL.OPEN)).toBeTruthy();
    expect(screen.getByText(/^Deepa · /)).toBeTruthy();
  });

  it("falls back to First Attempt when no person is sent, and shows no note line for an empty note", () => {
    render(<TicketSteps steps={[{ id: "3", toStatus: "OPEN", note: null, at: "2026-10-09T10:00:00.000Z", byVendor: false }]} />);
    expect(screen.getByText(/^First Attempt · /)).toBeTruthy();
    expect(document.querySelectorAll("li p").length).toBe(1);
  });

  it("lists the steps in the order given", () => {
    render(
      <TicketSteps
        steps={[
          { id: "1", toStatus: "OPEN", note: null, at: "2026-10-09T10:00:00.000Z", byVendor: true },
          { id: "2", toStatus: "OPEN", note: "Looking", at: "2026-10-10T10:00:00.000Z", byVendor: false, by: { name: "Deepa" } },
        ]}
      />,
    );
    expect(screen.getByRole("list", { name: "Ticket history" }).children.length).toBe(2);
  });
});
