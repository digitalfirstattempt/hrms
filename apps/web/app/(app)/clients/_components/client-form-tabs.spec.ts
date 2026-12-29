import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { CLIENT_FORM_TAB_LABEL, clientFormTabs, tabOfField, tabsWithErrors } from "./client-form-tabs";

const labels = (tabs: readonly (keyof typeof CLIENT_FORM_TAB_LABEL)[]) => tabs.map((t) => CLIENT_FORM_TAB_LABEL[t]);

describe("clientFormTabs (T-2347)", () => {
  it("gives a recruitment client the brief's seven tabs in order", () => {
    expect(labels(clientFormTabs("RECRUITMENT"))).toEqual([
      "Company details",
      "Contact & HR",
      "Recruitment commercials",
      "Replacement policy",
      "Payment terms",
      "Agreement & documents",
      "Approval & status",
    ]);
  });

  it("gives a payroll staffing client the brief's six tabs in order", () => {
    expect(labels(clientFormTabs("PAYROLL_STAFFING"))).toEqual([
      "Company details",
      "Contact & HR",
      "Payroll commercials",
      "Billing & payment terms",
      "Agreement & documents",
      "Approval & status",
    ]);
  });

  it("gives a Both client both commercial tabs, each once, and no Billing & payment terms tab (T-2347a)", () => {
    const tabs = clientFormTabs("BOTH");
    expect(new Set(tabs).size).toBe(tabs.length);
    const others = [...clientFormTabs("RECRUITMENT"), ...clientFormTabs("PAYROLL_STAFFING")].filter((t) => t !== "billingTerms");
    for (const t of others) expect(tabs).toContain(t);
    expect(tabs).not.toContain("billingTerms");
    expect(tabs).toHaveLength(8);
    expect(clientFormTabs("PAYROLL_STAFFING")).toContain("billingTerms");
  });
});

describe("tabOfField (T-2347)", () => {
  it("puts the drop payout rule with the replacement policy, or the payroll terms tab (T-2367)", () => {
    expect(tabOfField("dropPayoutRule", "RECRUITMENT")).toBe("replacementPolicy");
    expect(tabOfField("dropPayoutRule", "BOTH")).toBe("replacementPolicy");
    expect(tabOfField("dropPayoutRule", "PAYROLL_STAFFING")).toBe("billingTerms");
  });

  it("puts billing cycle and payment days in Recruitment commercials, or the payroll terms tab", () => {
    expect(tabOfField("creditDays", "RECRUITMENT")).toBe("recruitmentCommercials");
    expect(tabOfField("billingCycle", "RECRUITMENT")).toBe("recruitmentCommercials");
    expect(tabOfField("creditDays", "PAYROLL_STAFFING")).toBe("billingTerms");
    expect(tabOfField("billingCycle", "PAYROLL_STAFFING")).toBe("billingTerms");
    // Shared by both services, so a Both client shows them once, in Recruitment commercials (D-22347).
    expect(tabOfField("creditDays", "BOTH")).toBe("recruitmentCommercials");
    expect(tabOfField("billingCycle", "BOTH")).toBe("recruitmentCommercials");
  });

  it("puts billing days in the type's terms tab", () => {
    expect(tabOfField("billingDays", "RECRUITMENT")).toBe("paymentTerms");
    expect(tabOfField("billingDays", "PAYROLL_STAFFING")).toBe("billingTerms");
    expect(tabOfField("billingDays", "BOTH")).toBe("paymentTerms");
  });

  it("puts replacement days in Replacement policy, and nowhere for payroll staffing", () => {
    expect(tabOfField("replacementDeadlineDays", "RECRUITMENT")).toBe("replacementPolicy");
    expect(tabOfField("replacementConditions", "BOTH")).toBe("replacementPolicy");
    expect(tabOfField("replacementDeadlineDays", "PAYROLL_STAFFING")).toBeNull();
  });

  it("puts the starting terms and a list item by their first part", () => {
    expect(tabOfField("commercial.feePaise", "RECRUITMENT")).toBe("recruitmentCommercials");
    expect(tabOfField("commercial.slabs", "PAYROLL_STAFFING")).toBe("payrollCommercials");
    expect(tabOfField("locations.0.city", "BOTH")).toBe("company");
    for (const type of ["RECRUITMENT", "PAYROLL_STAFFING", "BOTH"] as const) expect(tabOfField("customFields.f1", type)).toBe("company");
    expect(tabOfField("status", "BOTH")).toBe("approval");
    expect(tabOfField("unknown", "BOTH")).toBeNull();
  });
});

describe("tabsWithErrors (T-2347)", () => {
  it("lists the tabs holding a refused field, in tab order", () => {
    const error = new ApiError(400, ["x", "y", "z"], undefined, { billingDays: ["x"], name: ["y"], creditDays: ["z"] });
    expect(tabsWithErrors(error, "RECRUITMENT")).toEqual(["company", "recruitmentCommercials", "paymentTerms"]);
  });

  it("lists nothing for an error with no fields or no error", () => {
    expect(tabsWithErrors(new ApiError(409, ["Taken"]), "RECRUITMENT")).toEqual([]);
    expect(tabsWithErrors(null, "RECRUITMENT")).toEqual([]);
  });
});
