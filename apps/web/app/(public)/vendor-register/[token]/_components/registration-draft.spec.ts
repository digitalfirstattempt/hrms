import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { registrationDraftFrom, resumeLink, resumeTokenFromHash, saveRegistrationDraftWith } from "./registration-draft";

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

  it("never keeps an identity, tax or bank number, even when one is typed (T-2340, D-22340)", () => {
    const values: Record<string, string> = {
      name: "Deepa Staff",
      aadhaar: "234567890123",
      pan: "ABCDE1234F",
      companyPan: "ABCDE1234G",
      bankAccount: "123456789012",
      ifsc: "HDFC0001234",
      accountHolderName: "Deepa",
      bankName: "Deepa Bank",
      authorizedPersonName: "Deepa",
    };
    const data = registrationDraftFrom((n) => values[n] ?? "", { vendorType: "AGENCY", baseState: "", locations: [] });
    expect(data).toEqual({ name: "Deepa Staff", vendorType: "AGENCY" });
  });
});

describe("saveRegistrationDraftWith", () => {
  const saved = { expiresAt: "2026-11-27T00:00:00.000Z" };
  const calls = () => ({
    create: vi.fn(async () => ({ ...saved, token: "new" })),
    update: vi.fn(async () => saved),
  });

  it("creates on the first save and updates by the token after", async () => {
    const first = calls();
    expect(await saveRegistrationDraftWith(null, first)).toEqual({ ...saved, token: "new", renewed: false });
    expect(first.update).not.toHaveBeenCalled();
    const later = calls();
    expect(await saveRegistrationDraftWith("old", later)).toEqual({ ...saved, token: "old", renewed: false });
    expect(later.update).toHaveBeenCalledWith("old");
    expect(later.create).not.toHaveBeenCalled();
  });

  it("makes a new draft and link when the saved one is no longer open", async () => {
    const c = calls();
    c.update.mockRejectedValueOnce(new ApiError(404, ["Not found"]));
    expect(await saveRegistrationDraftWith("old", c)).toEqual({ ...saved, token: "new", renewed: true });
    expect(c.create).toHaveBeenCalledOnce();
  });

  it("shows the create's error when the shared link itself is not valid", async () => {
    const c = calls();
    c.update.mockRejectedValueOnce(new ApiError(404, ["Not found"]));
    c.create.mockRejectedValueOnce(new ApiError(404, ["This link is not valid."]));
    await expect(saveRegistrationDraftWith("old", c)).rejects.toThrow("This link is not valid.");
  });

  it("never makes a new draft for any other failure", async () => {
    const c = calls();
    c.update.mockRejectedValueOnce(new ApiError(400, ["Too long"]));
    await expect(saveRegistrationDraftWith("old", c)).rejects.toThrow("Too long");
    expect(c.create).not.toHaveBeenCalled();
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
