import { GSTIN_CHECKSUM_MESSAGE, commercialModelRefusal, commercialTermsError, type CommercialTerms } from "@fa/shared";
import { describe, expect, it } from "vitest";
import {
  AGENCY_DEFAULT,
  FEE_MESSAGE,
  SOURCING_AMOUNT_MESSAGE,
  SOURCING_PERCENT_MESSAGE,
  clientFormProblems,
  clientFormSave,
  clientFormShape,
  firstProblemField,
  formText,
  sendsStartingTerms,
  withoutProblem,
  type ClientFormChoices,
} from "./client-body";
import type { CustomFieldDef } from "@/lib/custom-fields";
import type { Client } from "./queries";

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
  locations: [{ key: 0, city: "", state: "", address: "" }],
  commercial: null,
  custom: { fields: [], texts: {} },
  ...over,
});

const saved = (over: Partial<Client> = {}) =>
  ({ id: "c1", name: "Deepa Textiles", serviceType: "RECRUITMENT", feeModel: "PER_JOINING", gstin: null, status: "ON_HOLD", ...over }) as Client;

const flat: CommercialTerms = { model: "FLAT", feePaise: 3500000, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] };

const bodyOf = (text: Record<string, string>, c: ClientFormChoices) => {
  const result = clientFormSave(textOf(text), c);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.problems)}`);
  return result;
};

describe("clientFormSave on add", () => {
  it("sends the sheet's add body: On hold, the fee model and null for every empty input", () => {
    const { body, feePaise } = bodyOf({ name: "Deepa Textiles" }, choices());
    expect(feePaise).toBeNull();
    expect(body).toEqual({
      name: "Deepa Textiles",
      status: "ON_HOLD",
      serviceType: "RECRUITMENT",
      feeModel: "PER_JOINING",
      onboardingOwnerId: null,
      industry: null,
      city: null,
      state: null,
      address: null,
      locations: [],
      gstin: null,
      feePaise: null,
      feeCtcBasis: null,
      sourcingFeePaise: null,
      sourcingFeeBasisPoints: null,
      sourcingFeeCtcBasis: null,
      billingCycle: null,
      dropPayoutRule: "PRO_RATA",
      billingDays: null,
      creditDays: null,
      targetJoinings: null,
      replacementDeadlineDays: null,
      replacementConditions: null,
      closingDate: null,
      contractStartsOn: null,
      contractEndsOn: null,
    });
  });

  it("always sends On hold on add, whatever status the choices hold", () => {
    expect(bodyOf({ name: "Deepa" }, choices({ status: "ACTIVE" })).body.status).toBe("ON_HOLD");
  });

  it("sends the manager only for the Owner, and a named onboarding owner as its id", () => {
    expect(bodyOf({ name: "Deepa" }, choices()).body).not.toHaveProperty("managerId");
    const owner = bodyOf({ name: "Deepa" }, choices({ meIsOwner: true, managerId: "m2", onboardingOwnerId: "tl1" })).body;
    expect(owner).toMatchObject({ managerId: "m2", onboardingOwnerId: "tl1" });
  });

  it("turns typed rupees into paise (zero, decimals, commas) and whole numbers into numbers", () => {
    const { body, feePaise } = bodyOf(
      { name: "Deepa", fee: "25,000.5", sourcingFee: "0", billingDays: "45", creditDays: "0", targetJoinings: "20", replacementDeadlineDays: "15" },
      choices(),
    );
    expect(feePaise).toBe(2500050);
    expect(body).toMatchObject({ feePaise: 2500050, sourcingFeePaise: 0, billingDays: 45, creditDays: 0, targetJoinings: 20, replacementDeadlineDays: 15 });
  });

  it("upper-cases a valid GSTIN and trims the location rows", () => {
    const { body } = bodyOf(
      { name: "Deepa", gstin: "27aapfu0939f1zv" },
      choices({ locations: [{ key: 0, city: " Pune ", state: "", address: " " }, { key: 1, city: " ", state: "MH", address: "" }] }),
    );
    expect(body.gstin).toBe("27AAPFU0939F1ZV");
    expect(body.locations).toEqual([{ city: "Pune", state: null, address: null }]);
  });

  it("sends a percent sourcing fee in basis points with its basis, and a flat one with no basis", () => {
    const percent = bodyOf({ name: "Deepa", sourcingFee: "8.33" }, choices({ sourcingKind: "PERCENT", sourcingBasis: "MONTHLY_CTC" })).body;
    expect(percent).toMatchObject({ sourcingFeePaise: null, sourcingFeeBasisPoints: 833, sourcingFeeCtcBasis: "MONTHLY_CTC" });
    const empty = bodyOf({ name: "Deepa", sourcingFee: "" }, choices({ sourcingKind: "PERCENT", sourcingBasis: "MONTHLY_CTC" })).body;
    expect(empty).toMatchObject({ sourcingFeePaise: null, sourcingFeeBasisPoints: null, sourcingFeeCtcBasis: null });
    const amount = bodyOf({ name: "Deepa", sourcingFee: "10000" }, choices({ sourcingBasis: "MONTHLY_CTC" })).body;
    expect(amount).toMatchObject({ sourcingFeePaise: 1000000, sourcingFeeBasisPoints: null, sourcingFeeCtcBasis: null });
  });

  it("leaves the recruitment-only fields and the fee model out of a new Payroll Staffing client, with no fee", () => {
    const { body, feePaise } = bodyOf({ name: "Deepa", fee: "999", targetJoinings: "5" }, choices({ serviceType: "PAYROLL_STAFFING" }));
    expect(feePaise).toBeNull();
    expect(body.feePaise).toBeNull();
    for (const key of ["feeModel", "targetJoinings", "replacementDeadlineDays", "replacementConditions", "feeChangeReason", "commercial"]) expect(body).not.toHaveProperty(key);
  });

  it("sends valid starting terms only for the Owner on add", () => {
    expect(bodyOf({ name: "Deepa" }, choices({ meIsOwner: true, commercial: flat })).body.commercial).toEqual(flat);
    expect(bodyOf({ name: "Deepa" }, choices({ meIsOwner: false, commercial: flat })).body).not.toHaveProperty("commercial");
    expect(bodyOf({ name: "Deepa" }, choices({ meIsOwner: true, commercial: null })).body).not.toHaveProperty("commercial");
  });
});

describe("clientFormSave on edit", () => {
  it("sends the chosen status, the fee change reason, and leaves an unchanged GSTIN out", () => {
    const { body } = bodyOf({ name: "Deepa", gstin: "27aapfu0939f1za", feeChangeReason: "" }, choices({ client: saved({ gstin: "27AAPFU0939F1ZA" }), status: "CLOSED" }));
    expect(body.status).toBe("CLOSED");
    expect(body).toHaveProperty("feeChangeReason", null);
    expect(body).not.toHaveProperty("gstin");
  });

  it("does not check an unchanged GSTIN saved before the rule, but checks a changed one", () => {
    const old = choices({ client: saved({ gstin: "27AAPFU0939F1ZA" }) });
    expect(clientFormProblems(textOf({ gstin: "27AAPFU0939F1ZA" }), old)).toEqual({});
    expect(clientFormProblems(textOf({ gstin: "27AAPFU0939F1ZB" }), old).gstin).toBeTruthy();
  });

  it("clears the recruitment-only values when the edit moves the client to Payroll Staffing, and keeps the stored fee model", () => {
    const { body } = bodyOf({ name: "Deepa" }, choices({ client: saved({ feeModel: "PER_SELECTION" }), serviceType: "PAYROLL_STAFFING" }));
    expect(body).toMatchObject({ targetJoinings: null, replacementDeadlineDays: null, replacementConditions: null, feeModel: "PER_SELECTION" });
  });

  it("never sends starting terms on edit, even for the Owner", () => {
    const { body } = bodyOf({ name: "Deepa" }, choices({ client: saved(), meIsOwner: true, commercial: flat }));
    expect(body).not.toHaveProperty("commercial");
  });
});

describe("clientFormProblems", () => {
  it("is empty for an empty form", () => {
    expect(clientFormProblems(textOf({}), choices())).toEqual({});
  });

  it.each(["abc", "-5", "10.555"])("refuses the fee %s", (fee) => {
    expect(clientFormProblems(textOf({ fee }), choices())).toEqual({ feePaise: FEE_MESSAGE });
  });

  it("does not check the fee of a new Payroll Staffing client (it is not sent)", () => {
    expect(clientFormProblems(textOf({ fee: "abc" }), choices({ serviceType: "PAYROLL_STAFFING" }))).toEqual({});
  });

  it("refuses a flat sourcing fee that is not rupees", () => {
    expect(clientFormProblems(textOf({ sourcingFee: "ten" }), choices())).toEqual({ sourcingFeePaise: SOURCING_AMOUNT_MESSAGE });
  });

  it.each([
    ["0", true],
    ["0.01", false],
    ["100", false],
    ["100.01", true],
    ["abc", true],
  ])("checks the percent sourcing fee %s at the 0 and 100 bounds", (sourcingFee, refused) => {
    const problems = clientFormProblems(textOf({ sourcingFee }), choices({ sourcingKind: "PERCENT" }));
    expect(problems).toEqual(refused ? { sourcingFeePaise: SOURCING_PERCENT_MESSAGE } : {});
  });

  it("refuses a GSTIN with a wrong check character, after upper-casing (T-2441)", () => {
    expect(clientFormProblems(textOf({ gstin: "27aapfu0939f1za" }), choices())).toEqual({ gstin: GSTIN_CHECKSUM_MESSAGE });
  });

  it("refuses starting terms the draft could not read, terms with a missing fee, and a model of the other family", () => {
    const owner = (c: ClientFormChoices["commercial"], serviceType: ClientFormChoices["serviceType"] = "RECRUITMENT") => choices({ meIsOwner: true, commercial: c, serviceType });
    expect(clientFormProblems(textOf({}), owner("Enter the fee in rupees, for example 35000.")).commercial).toBe("Enter the fee in rupees, for example 35000.");
    const perHead: CommercialTerms = { ...flat, model: "PER_HEAD", feePaise: null };
    expect(clientFormProblems(textOf({}), owner(perHead, "PAYROLL_STAFFING")).commercial).toBe(commercialTermsError(perHead));
    expect(clientFormProblems(textOf({}), owner(flat, "PAYROLL_STAFFING")).commercial).toBe(commercialModelRefusal("FLAT", "PAYROLL_STAFFING"));
    // A Manager's terms are never sent, so never checked.
    expect(clientFormProblems(textOf({}), choices({ commercial: "Bad" }))).toEqual({});
  });

  it("finds every problem at once, and the save refuses with all of them", () => {
    const c = choices({ meIsOwner: true, commercial: "Bad terms" });
    const text = textOf({ fee: "x", sourcingFee: "y", gstin: "27aapfu0939f1za" });
    const result = clientFormSave(text, c);
    expect(result).toEqual({ ok: false, problems: { feePaise: FEE_MESSAGE, sourcingFeePaise: SOURCING_AMOUNT_MESSAGE, gstin: GSTIN_CHECKSUM_MESSAGE, commercial: "Bad terms" } });
  });
});

describe("firstProblemField", () => {
  it("follows the check order fee, sourcing fee, GSTIN, terms", () => {
    expect(firstProblemField({})).toBeNull();
    expect(firstProblemField({ commercial: "x", gstin: "y" })).toBe("gstin");
    expect(firstProblemField({ commercial: "x", sourcingFeePaise: "y", feePaise: "z" })).toBe("feePaise");
    expect(firstProblemField({ commercial: "x" })).toBe("commercial");
  });
});

describe("clientFormShape and sendsStartingTerms", () => {
  it("marks a new payroll client and what an edit to payroll clears", () => {
    expect(clientFormShape({ client: null, serviceType: "PAYROLL_STAFFING" }).newPayroll).toBe(true);
    expect(clientFormShape({ client: saved(), serviceType: "PAYROLL_STAFFING" }).newPayroll).toBe(false);
    expect(clientFormShape({ client: saved(), serviceType: "PAYROLL_STAFFING" }).clears("targetJoinings")).toBe(true);
    expect(clientFormShape({ client: null, serviceType: "PAYROLL_STAFFING" }).clears("targetJoinings")).toBe(false);
    expect(clientFormShape({ client: saved({ serviceType: "PAYROLL_STAFFING" }), serviceType: "PAYROLL_STAFFING" }).clears("targetJoinings")).toBe(false);
    expect(clientFormShape({ client: null, serviceType: "BOTH" }).shows("targetJoinings")).toBe(true);
  });

  it("lets only the Owner send terms, and only on add", () => {
    expect(sendsStartingTerms({ client: null, meIsOwner: true })).toBe(true);
    expect(sendsStartingTerms({ client: null, meIsOwner: false })).toBe(false);
    expect(sendsStartingTerms({ client: saved(), meIsOwner: true })).toBe(false);
  });
});

describe("formText", () => {
  it("reads inputs by name, trimmed, and an absent one as empty", () => {
    const form = { elements: [] } as unknown as HTMLFormElement;
    const data = new Map([["name", "  Deepa  "]]);
    const OriginalFormData = globalThis.FormData;
    globalThis.FormData = class {
      get(name: string) {
        return data.get(name) ?? null;
      }
    } as unknown as typeof FormData;
    try {
      const text = formText(form);
      expect(text("name")).toBe("Deepa");
      expect(text("city")).toBe("");
    } finally {
      globalThis.FormData = OriginalFormData;
    }
  });
});

describe("custom fields in the client body (T-2425)", () => {
  const def = (id: string, type: CustomFieldDef["type"], options: string[] = []): CustomFieldDef => ({ id, label: id, type, options, hint: null });
  const fields = [def("tier", "SELECT", ["Gold"]), def("seats", "NUMBER"), def("portal", "BOOLEAN"), def("zones", "MULTISELECT", ["N", "S"])];

  it("sends only the filled values of a new client, 0 and no included", () => {
    const { body } = bodyOf({ name: "Deepa" }, choices({ custom: { fields, texts: { tier: "", seats: "0", portal: "no", zones: [] } } }));
    expect(body.customFields).toEqual({ seats: 0, portal: false });
  });

  it("leaves the map out when nothing is filled or there are no fields", () => {
    expect(bodyOf({ name: "Deepa" }, choices({ custom: { fields, texts: {} } })).body.customFields).toEqual({});
    expect(bodyOf({ name: "Deepa" }, choices()).body).not.toHaveProperty("customFields");
  });

  it("sends only what an edit changed: a new value, and null for a cleared one", () => {
    const client = saved({ customFields: { tier: "Gold", seats: 5, zones: ["N"] } });
    const { body } = bodyOf({ name: "Deepa" }, choices({ client, custom: { fields, texts: { tier: "", seats: "5", portal: "yes", zones: ["N"] } } }));
    expect(body.customFields).toEqual({ tier: null, portal: true });
  });

  it("never sends back an unchanged value whose option was removed, so it cannot block the save (D-22407)", () => {
    const client = saved({ customFields: { tier: "Bronze" } });
    const { body } = bodyOf({ name: "Deepa" }, choices({ client, custom: { fields, texts: { tier: "Bronze" } } }));
    expect(body.customFields).toEqual({});
  });

  it("refuses text in a number field by its property, after the form's own checks", () => {
    const c = choices({ custom: { fields, texts: { seats: "many" } } });
    expect(clientFormProblems(textOf({}), c)).toEqual({ "customFields.seats": "Enter a number for seats." });
    expect(clientFormSave(textOf({}), c).ok).toBe(false);
    expect(firstProblemField(clientFormProblems(textOf({}), c))).toBe("customFields.seats");
    expect(firstProblemField(clientFormProblems(textOf({ fee: "abc" }), c))).toBe("feePaise");
  });

  it("names a required field left empty, on add and on an edit, and never one with a value (T-2425a)", () => {
    const required = [{ ...def("tier", "SELECT", ["Gold"]), required: true }];
    const problems = (tier: string, client: Client | null = null) => clientFormProblems(textOf({}), choices({ client, custom: { fields: required, texts: { tier } } }));
    expect(problems("")).toEqual({ "customFields.tier": "Fill in tier." });
    expect(problems("", saved({ customFields: {} }))).toHaveProperty("customFields.tier");
    expect(problems("Gold")).toEqual({});
  });

  it("drops one problem and keeps the rest", () => {
    expect(withoutProblem({ a: "x", b: "y" }, "a")).toEqual({ b: "y" });
    expect(withoutProblem({ b: "y" }, "gone")).toEqual({ b: "y" });
  });
});
