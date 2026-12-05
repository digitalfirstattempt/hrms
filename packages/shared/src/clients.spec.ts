import { describe, expect, it } from "vitest";
import { defaultPermission, isGrantablePermission } from "./permissions.js";
import { ROLES } from "./roles.js";
import {
  CLIENT_BILLING_CYCLE_FIELD,
  CLIENT_COMMERCIAL_FIELD_LABEL,
  CLIENT_DROP_PAYOUT_RULES,
  CLIENT_DROP_PAYOUT_RULE_FIELD,
  CLIENT_DROP_PAYOUT_RULE_LABEL,
  CLIENT_DROP_PAYOUT_RULE_WHY,
  DEFAULT_CLIENT_DROP_PAYOUT_RULE,
  CLIENT_COMMERCIAL_FIELDS,
  CLIENT_FEE_HISTORY_ROLES,
  CLIENT_STATUS_LABEL,
  RECRUITMENT_ONLY_CLIENT_FIELDS,
  clientFieldRefusal,
  clientFieldsForServiceType,
  commercialModelRefusal,
  CLIENT_SUBMISSION_FIELDS,
  canSeeClientFee,
  canSetSubmissionFields,
  missingSubmissionFieldSentence,
  missingSubmissionFields,
  type SubmissionFieldCandidate,
} from "./clients.js";
import { PERMISSION_MODULES } from "./permissions.js";

describe("canSeeClientFee (T-1762, Excel FLOW-016)", () => {
  it.each([
    ["BOSS", true],
    ["MANAGER", true],
    ["ACCOUNTS", true],
    ["TL", false],
    ["RECRUITER", false],
    ["NOBODY", false],
  ])("%s sees the client fee: %s", (role, expected) => {
    expect(canSeeClientFee(role)).toBe(expected);
  });
});

describe("CLIENT_FEE_HISTORY_ROLES", () => {
  it("is management and finance, never a TL or Recruiter (Excel FLOW-016)", () => {
    expect([...CLIENT_FEE_HISTORY_ROLES].sort()).toEqual(["ACCOUNTS", "BOSS", "MANAGER"]);
  });

  it("is narrower than who may view a client by default", () => {
    const viewers: readonly string[] = PERMISSION_MODULES.clients.defaults.view;
    for (const role of CLIENT_FEE_HISTORY_ROLES) expect(viewers).toContain(role);
    expect(viewers).toContain("TL");
  });
});

describe("client submission fields (T-2316)", () => {
  const full: SubmissionFieldCandidate = {
    currentCtcPaise: 1,
    expectedCtcPaise: 1,
    noticePeriodDays: 0,
    currentLocation: "Pune",
    dateOfBirth: "1990-01-01",
    skills: "java",
    resumeKey: "k",
  };
  const empty: SubmissionFieldCandidate = {
    currentCtcPaise: null,
    expectedCtcPaise: null,
    noticePeriodDays: null,
    currentLocation: " ",
    dateOfBirth: null,
    skills: null,
    resumeKey: null,
  };

  it("lists the seven allowed fields", () => {
    expect([...CLIENT_SUBMISSION_FIELDS]).toEqual([
      "currentCtc",
      "expectedCtc",
      "noticePeriod",
      "currentLocation",
      "dateOfBirth",
      "skills",
      "resume",
    ]);
  });

  it("only the Owner and Managers set them", () => {
    expect(canSetSubmissionFields("BOSS")).toBe(true);
    expect(canSetSubmissionFields("MANAGER")).toBe(true);
    expect(canSetSubmissionFields("TL")).toBe(false);
    expect(canSetSubmissionFields("RECRUITER")).toBe(false);
  });

  it("finds nothing missing when nothing is required or all is filled (zero notice days counts as filled)", () => {
    expect(missingSubmissionFields(empty, [])).toEqual([]);
    expect(missingSubmissionFields(full, [...CLIENT_SUBMISSION_FIELDS])).toEqual([]);
  });

  it("names missing fields in allow-list order and ignores unknown values", () => {
    expect(missingSubmissionFields(empty, ["resume", "expectedCtc", "bogus", "currentLocation"])).toEqual([
      "expectedCtc",
      "currentLocation",
      "resume",
    ]);
  });

  it("words one sentence naming the first missing field", () => {
    expect(missingSubmissionFieldSentence([])).toBeNull();
    expect(missingSubmissionFieldSentence(["noticePeriod", "resume"])).toBe(
      "This client needs the candidate's notice period before they can be put forward. Add it on the candidate first.",
    );
  });
});

describe("clientFieldsForServiceType (T-2344, D-22344)", () => {
  it("lets a Recruitment client use every field and only the placement fee models", () => {
    const fields = clientFieldsForServiceType("RECRUITMENT");
    expect(fields.refused).toEqual([]);
    expect(fields.commercialModels).toEqual(["FLAT", "PERCENT_OF_CTC", "SLAB", "MILESTONE"]);
  });

  it("refuses the recruitment-only fields on a Payroll Staffing client and offers only staffing models", () => {
    const fields = clientFieldsForServiceType("PAYROLL_STAFFING");
    expect(fields.refused).toEqual(["feeModel", "targetJoinings", "replacementDeadlineDays", "replacementConditions"]);
    expect(fields.commercialModels).toEqual(["PER_HEAD", "RETAINER", "MARKUP", "COST_PLUS"]);
  });

  it("lets a Both client use every field and every model", () => {
    const fields = clientFieldsForServiceType("BOTH");
    expect(fields.refused).toEqual([]);
    expect(fields.commercialModels).toHaveLength(8);
  });

  it("logs every refused field as a commercial field", () => {
    for (const field of RECRUITMENT_ONLY_CLIENT_FIELDS) expect(CLIENT_COMMERCIAL_FIELDS).toContain(field);
    expect(CLIENT_COMMERCIAL_FIELDS).toContain("billingCycle");
  });

  it("says why in a plain sentence", () => {
    expect(clientFieldRefusal("targetJoinings")).toBe(
      "Target joinings is for recruitment clients. Leave it empty on a Payroll Staffing client.",
    );
    expect(commercialModelRefusal("PER_HEAD", "PAYROLL_STAFFING")).toBeNull();
    expect(commercialModelRefusal("SLAB", "BOTH")).toBeNull();
    expect(commercialModelRefusal("SLAB", "PAYROLL_STAFFING")).toMatch(/^Slab by annual CTC is a recruitment fee\./);
    expect(commercialModelRefusal("RETAINER", "RECRUITMENT")).toMatch(/is a payroll staffing fee\./);
  });

  it("shows a CLOSED client as Inactive", () => {
    expect(CLIENT_STATUS_LABEL.CLOSED).toBe("Inactive");
  });
});

describe("CLIENT_BILLING_CYCLE_FIELD (T-2347a, D-22347a)", () => {
  it("names the billing cycle one way for every client type", () => {
    expect(CLIENT_BILLING_CYCLE_FIELD).toEqual({ label: "Billing cycle", hint: "How often the client is invoiced" });
  });
});

describe("client drop payout rule (T-2367)", () => {
  it("lists Zero, Pro rata and Full with a label each, Pro rata by default", () => {
    expect(CLIENT_DROP_PAYOUT_RULES).toEqual(["ZERO", "PRO_RATA", "FULL"]);
    expect(Object.keys(CLIENT_DROP_PAYOUT_RULE_LABEL).sort()).toEqual([...CLIENT_DROP_PAYOUT_RULES].sort());
    expect(DEFAULT_CLIENT_DROP_PAYOUT_RULE).toBe("PRO_RATA");
    expect(CLIENT_DROP_PAYOUT_RULE_FIELD.label).toBe("Drop payout rule");
  });

  it("says why for the field and for every rule, one short sentence pair each (T-2440)", () => {
    expect(CLIENT_DROP_PAYOUT_RULE_FIELD.hint).toBe("Vendor payout and incentive when a candidate drops inside the replacement period");
    expect(CLIENT_DROP_PAYOUT_RULE_FIELD.why).toMatch(/^Match it to the client deal/);
    expect(Object.keys(CLIENT_DROP_PAYOUT_RULE_WHY).sort()).toEqual([...CLIENT_DROP_PAYOUT_RULES].sort());
    for (const rule of CLIENT_DROP_PAYOUT_RULES) {
      const why = CLIENT_DROP_PAYOUT_RULE_WHY[rule];
      expect(why.trim().length).toBeGreaterThan(0);
      expect(why).toMatch(/Pick it when /);
      expect(why).toMatch(/\.$/);
      expect(why.length).toBeLessThanOrEqual(160);
    }
    expect(new Set(Object.values(CLIENT_DROP_PAYOUT_RULE_WHY)).size).toBe(CLIENT_DROP_PAYOUT_RULES.length);
  });

  it("maps each rule to its own reason: Zero takes all back, Pro rata pays days served, Full takes nothing back (T-2440)", () => {
    expect(CLIENT_DROP_PAYOUT_RULE_WHY.ZERO).toMatch(/whole payout/);
    expect(CLIENT_DROP_PAYOUT_RULE_WHY.PRO_RATA).toMatch(/days the candidate served/);
    expect(CLIENT_DROP_PAYOUT_RULE_WHY.FULL).toMatch(/^Nothing is taken back/);
  });

  it("is a commercial field, so an edit leaves a before and after row and sends an approved client back", () => {
    expect(CLIENT_COMMERCIAL_FIELDS).toContain("dropPayoutRule");
    expect(CLIENT_COMMERCIAL_FIELD_LABEL.dropPayoutRule).toBe("Drop payout rule");
  });

  it("is common to every service type (a required column, never refused on Payroll Staffing)", () => {
    expect(RECRUITMENT_ONLY_CLIENT_FIELDS as readonly string[]).not.toContain("dropPayoutRule");
  });

  it("is edited by the roles that edit a client: the Owner and a Manager, nobody else even by a grant", () => {
    for (const role of ROLES) {
      const may = role === "BOSS" || role === "MANAGER";
      expect(defaultPermission(role, "clients", "edit")).toBe(may);
      expect(isGrantablePermission(role, "clients", "edit")).toBe(may);
    }
  });
});
