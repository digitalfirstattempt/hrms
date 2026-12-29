import { describe, expect, it, vi } from "vitest";
import { lineupSheetQuery } from "./interviews";

// The API client needs NEXT_PUBLIC_API_URL at import; nothing here calls it.
vi.mock("@/lib/api/client", () => ({ api: {} }));

describe("lineupSheetQuery (T-2469)", () => {
  it("reads the kind and the days, and no outcome key when none is chosen", () => {
    expect(lineupSheetQuery("FRESH", "2026-12-07", "2026-12-13", 2, 20)).toEqual({ lineup: "FRESH", from: "2026-12-07", to: "2026-12-13", page: 2, pageSize: 20 });
    expect("postInterviewStatus" in lineupSheetQuery("FRESH", "2026-12-07", "2026-12-07", 1, 20, undefined)).toBe(false);
  });

  it("narrows the sheet to one post-interview outcome", () => {
    expect(lineupSheetQuery("RESCHEDULED", "2026-12-07", "2026-12-07", 1, 20, "SHARED_WITH_CLIENT")).toEqual({
      lineup: "RESCHEDULED",
      from: "2026-12-07",
      to: "2026-12-07",
      page: 1,
      pageSize: 20,
      postInterviewStatus: "SHARED_WITH_CLIENT",
    });
  });
});
