// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { RaiseTicketSheet } from "./raise-ticket-sheet";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/vendor-session", async (original) => ({ ...(await original<typeof import("@/lib/vendor-session")>()), useCurrentVendor: () => ({ agencyName: "Kumar Staffing", isMain: true }) }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

describe("RaiseTicketSheet candidate picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "Candidate",
    path: "/vendor-portal/submissions",
    row: (n) => ({ id: `s${n}`, name: `Deepa ${n}`, submittedAt: "2026-03-10T20:00:00.000Z" }),
    show: () => {
      renderWithQuery(<RaiseTicketSheet open onOpenChange={vi.fn()} onRaised={vi.fn()} />);
      fireEvent.keyDown(document.body, { key: "Escape" });
      const kind = screen.getByLabelText(/^About/, { selector: "button" });
      fireEvent.keyDown(kind, { key: "ArrowDown" });
      fireEvent.click(screen.getByRole("option", { name: "Submission" }));
    },
  });
});
