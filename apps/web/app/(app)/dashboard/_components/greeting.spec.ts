import { describe, expect, it } from "vitest";
import { dashboardSubtitle, greeting } from "./greeting";

describe("greeting", () => {
  it("follows the hour", () => {
    expect(greeting(0, "Deepa")).toBe("Good morning, Deepa");
    expect(greeting(11, "Deepa")).toBe("Good morning, Deepa");
    expect(greeting(12, "Deepa")).toBe("Good afternoon, Deepa");
    expect(greeting(16, "Deepa")).toBe("Good afternoon, Deepa");
    expect(greeting(17, "Deepa")).toBe("Good evening, Deepa");
  });

  it("uses the first name only, and none when the name is blank", () => {
    expect(greeting(9, "  Deepa Rao ")).toBe("Good morning, Deepa");
    expect(greeting(9, " ")).toBe("Good morning");
  });
});

describe("dashboardSubtitle", () => {
  it("has a line for every role", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"] as const) {
      expect(dashboardSubtitle(role).length).toBeGreaterThan(0);
    }
    expect(dashboardSubtitle("BOSS")).not.toBe(dashboardSubtitle("MANAGER"));
  });
});
