import { EMAIL_MESSAGE, GSTIN_CHECKSUM_MESSAGE, GSTIN_MESSAGE, GSTIN_STATE_MESSAGE, PHONE_MESSAGE, PIN_MESSAGE } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { registrationProblems } from "./registration-problems";

const valid = { contactEmail: "contact@agency.example", contactPhone: "+91 98765 43210", alternatePhone: "", gstin: "27aapfu0939f1zv", basePin: "411001" };

describe("registrationProblems (T-2441a)", () => {
  it("passes valid values, a lower-case GSTIN and empty optional ones", () => {
    expect(registrationProblems(valid)).toEqual({});
    expect(registrationProblems({ ...valid, gstin: "", alternatePhone: "09876543210" })).toEqual({});
  });

  it("leaves empty required inputs to the browser and the API", () => {
    expect(registrationProblems({ contactEmail: "", contactPhone: "", alternatePhone: "", gstin: "", basePin: "" })).toEqual({});
  });

  it("names each bad field with the shared sentence", () => {
    expect(registrationProblems({ contactEmail: "contact@agency", contactPhone: "022 2345 6789", alternatePhone: "98765", gstin: "27AAPFU0939F1Z", basePin: "011001" })).toEqual({
      contactEmail: EMAIL_MESSAGE,
      contactPhone: PHONE_MESSAGE,
      alternatePhone: PHONE_MESSAGE,
      gstin: GSTIN_MESSAGE,
      basePin: PIN_MESSAGE,
    });
  });

  it("names a GSTIN's bad state code or check character", () => {
    expect(registrationProblems({ ...valid, gstin: "00AAPFU0939F1ZV" })).toEqual({ gstin: GSTIN_STATE_MESSAGE });
    expect(registrationProblems({ ...valid, gstin: "27AAPFU0939F1ZW" })).toEqual({ gstin: GSTIN_CHECKSUM_MESSAGE });
  });

  it("refuses a 5-digit PIN and letters", () => {
    expect(registrationProblems({ ...valid, basePin: "41100" }).basePin).toBe(PIN_MESSAGE);
    expect(registrationProblems({ ...valid, basePin: "41100A" }).basePin).toBe(PIN_MESSAGE);
  });
});
