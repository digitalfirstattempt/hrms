import { describe, expect, it } from "vitest";
import { registrationDraftFrom, resumeLink, resumeTokenFromHash } from "./registration-draft";

describe("registrationDraftFrom", () => {
  it("keeps typed text as typed, drops empty inputs and empty working rows", () => {
    const values: Record<string, string> = { name: "Deepa Staff", contactPhone: "98765", city: "" };
    const data = registrationDraftFrom((n) => values[n] ?? "", {
      vendorType: "FREELANCER",
      baseState: "",
      locations: [
        { city: " Pune ", state: "" },
        { city: "", state: "" },
        { city: "", state: "Karnataka" },
      ],
    });
    expect(data).toEqual({
      name: "Deepa Staff",
      contactPhone: "98765",
      vendorType: "FREELANCER",
      workingLocations: [{ city: "Pune" }, { city: "", state: "Karnataka" }],
    });
  });

  it("keeps the base state when one is picked and never sends a file or the agreement tick", () => {
    const data = registrationDraftFrom(() => "", { vendorType: "AGENCY", baseState: "Maharashtra", locations: [] });
    expect(data).toEqual({ vendorType: "AGENCY", baseState: "Maharashtra" });
  });
});

describe("resume link", () => {
  it("reads the token from the fragment only", () => {
    expect(resumeTokenFromHash("#resume=abc")).toBe("abc");
    expect(resumeTokenFromHash("resume=abc")).toBe("abc");
    expect(resumeTokenFromHash("#other=1")).toBeNull();
    expect(resumeTokenFromHash("#resume=")).toBeNull();
    expect(resumeTokenFromHash("")).toBeNull();
  });

  it("puts the token in the fragment of this page", () => {
    expect(resumeLink("https://app.test", "/vendor-register/link", "tok")).toBe("https://app.test/vendor-register/link#resume=tok");
  });
});
