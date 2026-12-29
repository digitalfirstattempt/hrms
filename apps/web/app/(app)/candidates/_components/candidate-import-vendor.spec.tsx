// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { apiOk, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { CandidateImportSheet } from "./candidate-import-sheet";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", name: "Deepa Owner", role: "BOSS" }) }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

describe("CandidateImportSheet source vendor picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "Source vendor",
    path: "/vendors",
    row: (n) => ({ id: `v${n}`, name: `Deepa ${n}`, code: n }),
    show: async () => {
      // The picker is on the mapping step, after the file is read.
      api.POST.mockResolvedValue(apiOk({ format: "CSV", headers: ["Name", "Mobile"], sample: [], rowCount: 1, suggestedMapping: { name: "Name", phone: "Mobile" } }));
      renderWithQuery(<CandidateImportSheet open onOpenChange={vi.fn()} />);
      // jsdom's FormData does not read a file input that a test filled.
      vi.spyOn(FormData.prototype, "get").mockReturnValueOnce(new File(["Name,Mobile"], "deepa.csv", { type: "text/csv" }));
      fireEvent.click(screen.getByRole("button", { name: "Read file" }));
      await screen.findByText("deepa.csv");
    },
    filters: { status: "ACTIVE" },
  });
});
