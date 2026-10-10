import { describe, expect, it } from "vitest";
import { formatMinutes, lateLabel, leaveCode, shiftLabel } from "./format";

describe("attendance format", () => {
  it("writes minutes as hours and minutes", () => {
    expect(formatMinutes(0)).toBe("0m");
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(510)).toBe("8h 30m");
  });

  it("labels the late mark", () => {
    expect(lateLabel(null)).toBeNull();
    expect(lateLabel(0)).toBe("On time");
    expect(lateLabel(75)).toBe("Late 1h 15m");
  });

  it("labels a shift and a leave code", () => {
    expect(shiftLabel("09:30", "18:30")).toBe("09:30–18:30");
    expect(shiftLabel(null, null)).toBe("No shift");
    expect(leaveCode(7)).toBe("LV-0007");
  });
});
