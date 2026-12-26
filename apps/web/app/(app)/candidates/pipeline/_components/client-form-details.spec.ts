import { describe, expect, it } from "vitest";
import { detailInputsBody } from "./client-form-details";

const ALL = ["email", "education", "experienceMonths", "dateOfBirth"] as const;
const TODAY = "2026-12-26";
const full = { email: " deepa@example.com ", education: "B.Com", years: "2", months: "6", dateOfBirth: "2000-03-31" };

describe("detailInputsBody (T-2540, D-22533)", () => {
  it("gives the trimmed details, experience in months", () => {
    expect(detailInputsBody(ALL, full, TODAY)).toEqual({
      body: { email: "deepa@example.com", education: "B.Com", experienceMonths: 30, dateOfBirth: "2000-03-31" },
      errors: {},
    });
  });

  it("asks for each one left empty", () => {
    expect(detailInputsBody(ALL, { education: "  " }, TODAY)).toEqual({
      body: {},
      errors: {
        email: "Enter the email.",
        education: "Enter the qualification.",
        experienceMonths: "Enter the experience, 0 for a fresher.",
        dateOfBirth: "Enter the date of birth.",
      },
    });
  });

  it("takes 0 years for a fresher and today as the last date of birth", () => {
    expect(detailInputsBody(["experienceMonths", "dateOfBirth"], { years: "0", dateOfBirth: TODAY }, TODAY)).toEqual({
      body: { experienceMonths: 0, dateOfBirth: TODAY },
      errors: {},
    });
  });

  it("refuses a wrong email, experience or date of birth", () => {
    expect(detailInputsBody(ALL, { ...full, email: "deepa", years: "2.5", dateOfBirth: "2026-12-27" }, TODAY).errors).toEqual({
      email: "Enter a valid email address.",
      experienceMonths: "Enter whole years and months, up to 50 years.",
      dateOfBirth: "The date of birth cannot be in the future.",
    });
    expect(detailInputsBody(ALL, { ...full, years: "51" }, TODAY).errors.experienceMonths).toBeDefined();
  });

  it("ignores what is typed for a detail the candidate has", () => {
    expect(detailInputsBody(["education"], full, TODAY).body).toEqual({ education: "B.Com" });
  });
});
