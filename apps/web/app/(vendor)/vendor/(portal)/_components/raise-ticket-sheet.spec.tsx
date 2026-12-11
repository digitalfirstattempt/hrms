// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { openPickers } from "@/lib/testing/paged-picker";
import { RaiseTicketSheet } from "./raise-ticket-sheet";

const page = (items: unknown[]) => ({ data: { items, page: 1, pageSize: 20, total: items.length }, error: null, isPending: false });
vi.mock("./queries", () => ({
  useRaiseTicket: () => ({ mutate: vi.fn(), error: null, isPending: false }),
  usePortalPayouts: () => page([]),
  // The API sends `submittedAt` as an ISO instant, not a business date.
  useSubmissions: () => page([{ id: "s1", name: "Deepa", submittedAt: "2026-03-10T20:00:00.000Z" }]),
}));

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("RaiseTicketSheet", () => {
  it("lists a vendor's submissions by their India day (T-1677)", async () => {
    const user = userEvent.setup();
    render(<RaiseTicketSheet open onOpenChange={() => undefined} onRaised={() => undefined} />);
    await user.click(screen.getByRole("combobox", { name: /About/ }));
    await user.click(screen.getByRole("option", { name: "Submission" }));
    // 20:00 UTC on 10 March is 11 March in India. The submission picker is a drop-down: open it to read its rows.
    await vi.waitFor(() => {
      openPickers();
      expect(screen.getByText("Submitted 11 Mar 2026")).toBeTruthy();
    });
  });
});
