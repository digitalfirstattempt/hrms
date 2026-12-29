import { CLIENT_BILLING_CYCLE_FIELD, CLIENT_DROP_PAYOUT_RULE_FIELD, type CommercialTerms } from "@fa/shared";
import { describe, expect, it } from "vitest";
import type { ReviewSection } from "@/components/patterns/review-cards";
import { AGENCY_DEFAULT, type ClientFormChoices } from "./client-body";
import {
  CLIENT_NEW_HREF,
  CLIENT_WIZARD_STEP_LABEL,
  CLIENT_WIZARD_STEP_SUBTITLE,
  clientListHref,
  clientReviewMissing,
  clientReviewSections,
  clientStepOfField,
  clientStepValue,
  clientWizardSteps,
  firstClientStepWithFieldError,
  nativeProblem,
  type NativeCheck,
} from "./client-wizard";

const textOf =
  (values: Record<string, string>) =>
  (name: string): string =>
    values[name] ?? "";

const choices = (over: Partial<ClientFormChoices> = {}): ClientFormChoices => ({
  client: null,
  meIsOwner: false,
  status: "ON_HOLD",
  serviceType: "RECRUITMENT",
  feeModel: "PER_JOINING",
  managerId: "m1",
  onboardingOwnerId: AGENCY_DEFAULT,
  feeCtcBasis: null,
  billingCycle: null,
  dropPayoutRule: "PRO_RATA",
  sourcingKind: "AMOUNT",
  sourcingBasis: null,
  locations: [],
  commercial: null,
  custom: { fields: [], texts: {} },
  ...over,
});
const labels = { manager: "Me (Owner)", onboardingOwner: "Agency default" };

const valid = { valid: true, valueMissing: false, rangeUnderflow: false, rangeOverflow: false, stepMismatch: false, badInput: false, tooLong: false };
const check = (over: Partial<NativeCheck["validity"]>, name = "creditDays"): NativeCheck => ({ name, validity: { ...valid, valid: false, ...over }, min: "0", max: "180", maxLength: 160 });

const rowsOf = (sections: ReviewSection[], key: string) => Object.fromEntries((sections.find((s) => s.key === key)?.rows ?? []).map((r) => [r.label, r.value]));

describe("clientWizardSteps", () => {
  it("gives each client type the sheet's create tabs, without contacts, agreement and approval, then Review", () => {
    expect(clientWizardSteps("RECRUITMENT")).toEqual(["company", "recruitmentCommercials", "replacementPolicy", "paymentTerms", "review"]);
    expect(clientWizardSteps("PAYROLL_STAFFING")).toEqual(["company", "payrollCommercials", "billingTerms", "review"]);
    expect(clientWizardSteps("BOTH")).toEqual(["company", "recruitmentCommercials", "payrollCommercials", "replacementPolicy", "paymentTerms", "review"]);
  });

  it("has a label and subtitle for every step, the field steps named as the sheet's tabs", () => {
    for (const type of ["RECRUITMENT", "PAYROLL_STAFFING", "BOTH"] as const) {
      for (const step of clientWizardSteps(type)) {
        expect(CLIENT_WIZARD_STEP_LABEL[step]).toBeTruthy();
        expect(CLIENT_WIZARD_STEP_SUBTITLE[step]).toBeTruthy();
      }
    }
    expect(CLIENT_WIZARD_STEP_LABEL.company).toBe("Company details");
    expect(CLIENT_WIZARD_STEP_LABEL.review).toBe("Review and add");
  });
});

describe("clientStepOfField", () => {
  it("places each field on the step of its tab for the type", () => {
    expect(clientStepOfField("name", "RECRUITMENT")).toBe(0);
    expect(clientStepOfField("gstin", "PAYROLL_STAFFING")).toBe(0);
    expect(clientStepOfField("feePaise", "RECRUITMENT")).toBe(1);
    expect(clientStepOfField("sourcingFeePaise", "BOTH")).toBe(2);
    expect(clientStepOfField("dropPayoutRule", "RECRUITMENT")).toBe(2);
    expect(clientStepOfField("dropPayoutRule", "PAYROLL_STAFFING")).toBe(2);
    expect(clientStepOfField("billingDays", "RECRUITMENT")).toBe(3);
    expect(clientStepOfField("locations.2.city", "RECRUITMENT")).toBe(0);
    expect(clientStepOfField("commercial.feePaise", "PAYROLL_STAFFING")).toBe(1);
  });

  it("gives null for a field on a tab that is not a step, or no tab", () => {
    expect(clientStepOfField("contractStartsOn", "RECRUITMENT")).toBeNull();
    expect(clientStepOfField("status", "RECRUITMENT")).toBeNull();
    expect(clientStepOfField("nothing", "RECRUITMENT")).toBeNull();
    expect(clientStepOfField("targetJoinings", "PAYROLL_STAFFING")).toBeNull();
  });
});

describe("firstClientStepWithFieldError", () => {
  it("picks the earliest step holding a refused field, ignoring fields on no step", () => {
    expect(firstClientStepWithFieldError({ billingDays: ["x"], gstin: ["y"] }, "RECRUITMENT")).toBe(0);
    expect(firstClientStepWithFieldError({ billingDays: ["x"], contractEndsOn: ["y"] }, "RECRUITMENT")).toBe(3);
    expect(firstClientStepWithFieldError({ contractEndsOn: ["y"] }, "RECRUITMENT")).toBeNull();
    expect(firstClientStepWithFieldError({}, "RECRUITMENT")).toBeNull();
  });
});

describe("nativeProblem", () => {
  it("is null for a valid input", () => {
    expect(nativeProblem({ ...check({}), validity: valid })).toBeNull();
  });

  it("words each broken limit", () => {
    expect(nativeProblem(check({ valueMissing: true }, "name"))).toBe("Enter the client name.");
    expect(nativeProblem(check({ valueMissing: true }, "other"))).toBe("Fill in this field.");
    expect(nativeProblem(check({ badInput: true }))).toBe("Enter a whole number.");
    expect(nativeProblem(check({ stepMismatch: true }))).toBe("Enter a whole number.");
    expect(nativeProblem(check({ rangeUnderflow: true }))).toBe("Enter 0 or more.");
    expect(nativeProblem(check({ rangeOverflow: true }))).toBe("Enter 180 or less.");
    expect(nativeProblem(check({ tooLong: true }))).toBe("Use 160 characters or fewer.");
    expect(nativeProblem(check({}))).toBe("Check this value.");
  });
});

describe("clientReviewSections", () => {
  it("reads back every field step of a recruitment client with the values entered", () => {
    const sections = clientReviewSections(
      textOf({
        name: "Deepa Textiles",
        industry: "BFSI",
        city: "Pune",
        state: "Maharashtra",
        gstin: "27aapfu0939f1zv",
        fee: "25000.5",
        targetJoinings: "20",
        sourcingFee: "10000",
        replacementDeadlineDays: "15",
        replacementConditions: "Once",
        creditDays: "30",
        billingDays: "45",
      }),
      choices({ feeCtcBasis: "MONTHLY_CTC", billingCycle: "QUARTERLY", dropPayoutRule: "ZERO", locations: [{ key: 0, city: "Pune", state: "MH", address: "" }, { key: 1, city: "Nashik", state: "", address: "" }] }),
      labels,
    );
    expect(sections.map((s) => [s.key, s.step])).toEqual([
      ["company", 0],
      ["recruitmentCommercials", 1],
      ["replacementPolicy", 2],
      ["paymentTerms", 3],
    ]);
    expect(rowsOf(sections, "company")).toEqual({
      "Client name": "Deepa Textiles",
      "Client type": "Recruitment",
      Industry: "BFSI",
      "Onboarding owner": "Agency default",
      "Billing city": "Pune",
      "Billing state": "Maharashtra",
      "Billing address": null,
      Locations: "Pune, MH; Nashik",
      GSTIN: "27AAPFU0939F1ZV",
    });
    const commercials = rowsOf(sections, "recruitmentCommercials");
    expect(commercials["Fee"]).toBe("₹25,000.50");
    expect(commercials["Target joinings"]).toBe("20");
    expect(commercials["One-time sourcing fee"]).toBe("₹10,000");
    expect(commercials["Starting commercial terms"]).toBe("Set by the Owner once the client is added");
    expect(commercials[CLIENT_BILLING_CYCLE_FIELD.label]).toBe("Quarterly");
    expect(commercials["Payment days"]).toBe("30 days");
    expect(rowsOf(sections, "replacementPolicy")).toMatchObject({ "Replacement deadline": "15 days", "Replacement conditions": "Once", [CLIENT_DROP_PAYOUT_RULE_FIELD.label]: "Zero" });
    expect(rowsOf(sections, "paymentTerms")).toEqual({ "Billing days": "45 days" });
  });

  it("shows the manager only to the Owner, and empty or default values as such", () => {
    const manager = clientReviewSections(textOf({}), choices({ meIsOwner: true }), labels);
    expect(rowsOf(manager, "company")["Manager"]).toBe("Me (Owner)");
    expect(rowsOf(manager, "recruitmentCommercials")).toMatchObject({ Fee: null, "Fee worked out on": "Not set", "Payment days": "Agency default", "Starting commercial terms": "Set once the client is added" });
    expect(rowsOf(clientReviewSections(textOf({}), choices(), labels), "company")).not.toHaveProperty("Manager");
  });

  it("ends Company details with the agency's own fields: values in words, null when empty or not valid (T-2425)", () => {
    const fields = [
      { id: "b", label: "Has portal", type: "BOOLEAN" as const, options: [], hint: null },
      { id: "t", label: "Tier", type: "TEXT" as const, options: [], hint: null },
    ];
    const company = (texts: Record<string, string>) => clientReviewSections(textOf({}), choices({ custom: { fields, texts } }), labels).find((s) => s.key === "company")?.rows.slice(-2);
    expect(company({ b: "no" })).toEqual([
      { label: "Has portal", value: "No" },
      { label: "Tier", value: null },
    ]);
    const number = [{ id: "n", label: "Seats", type: "NUMBER" as const, options: [], hint: null }];
    expect(rowsOf(clientReviewSections(textOf({}), choices({ custom: { fields: number, texts: { n: "many" } } }), labels), "company")["Seats"]).toBeNull();
  });

  it("names the starting terms' model, and nothing while the terms cannot be read", () => {
    const flat: CommercialTerms = { model: "FLAT", feePaise: 3500000, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] };
    expect(rowsOf(clientReviewSections(textOf({}), choices({ meIsOwner: true, commercial: flat }), labels), "recruitmentCommercials")["Starting commercial terms"]).toBe("Flat per placement");
    expect(rowsOf(clientReviewSections(textOf({}), choices({ meIsOwner: true, commercial: "Bad" }), labels), "recruitmentCommercials")["Starting commercial terms"]).toBeNull();
  });

  it("shows a typed fee that is not an amount as typed, and a percent sourcing fee with its basis", () => {
    const rows = rowsOf(clientReviewSections(textOf({ fee: "abc", sourcingFee: "8.33" }), choices({ sourcingKind: "PERCENT", feeCtcBasis: "MONTHLY_CTC" }), labels), "recruitmentCommercials");
    expect(rows["Fee"]).toBe("abc");
    expect(rows["One-time sourcing fee"]).toMatch(/^8\.33% of the /);
    const empty = rowsOf(clientReviewSections(textOf({}), choices({ sourcingKind: "PERCENT" }), labels), "recruitmentCommercials");
    expect(empty["One-time sourcing fee"]).toBeNull();
  });

  it("leaves the recruitment-only rows and the fee out of a new payroll client", () => {
    const sections = clientReviewSections(textOf({ fee: "100", targetJoinings: "5" }), choices({ serviceType: "PAYROLL_STAFFING" }), labels);
    expect(sections.map((s) => s.key)).toEqual(["company", "payrollCommercials", "billingTerms"]);
    const all = sections.flatMap((s) => s.rows.map((r) => r.label));
    for (const label of ["Fee", "Fee earned", "Target joinings", "Replacement deadline", "Replacement conditions"]) expect(all).not.toContain(label);
    expect(rowsOf(sections, "billingTerms")).toHaveProperty("Billing days");
  });
});

describe("clientStepValue", () => {
  it("is the first filled row of the step's card, or null", () => {
    const sections: ReviewSection[] = [{ key: "company", title: "Company details", step: 0, rows: [{ label: "A", value: null }, { label: "B", value: "" }, { label: "C", value: "Deepa" }] }];
    expect(clientStepValue(0, sections)).toBe("Deepa");
    expect(clientStepValue(1, sections)).toBeNull();
    expect(clientStepValue(0, [{ ...sections[0]!, rows: [{ label: "A", value: null }] }])).toBeNull();
  });
});

describe("clientReviewMissing", () => {
  it("lists each problem as step: sentence, in step order, without fields on no step", () => {
    expect(clientReviewMissing({ billingDays: "Enter 3650 or less.", name: "Enter the client name.", status: "x" }, "RECRUITMENT")).toEqual([
      "Company details: Enter the client name.",
      "Payment terms: Enter 3650 or less.",
    ]);
    expect(clientReviewMissing({}, "RECRUITMENT")).toEqual([]);
  });
});

describe("hrefs", () => {
  it("goes to the wizard, and back to the list with the new client open", () => {
    expect(CLIENT_NEW_HREF).toBe("/clients/new");
    expect(clientListHref()).toBe("/clients");
    expect(clientListHref("c 1")).toBe("/clients?open=c%201");
  });
});
