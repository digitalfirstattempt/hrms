import { CANDIDATE_GENDERS, CANDIDATE_SOURCES, isEmail, PHONE_MESSAGE, type CandidateGender, type CandidateSource } from "@fa/shared";
import { describe, expect, it } from "vitest";
import type { CandidateField } from "@/lib/candidate-fields";
import { rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import {
  candidateBody,
  candidateListHref,
  candidateNewHref,
  candidateReviewFields,
  candidateReviewMissing,
  candidateReviewSections,
  candidateStepValue,
  CANDIDATE_STEP_SUBTITLE,
  CANDIDATE_WIZARD_STEPS,
  CTC_PROBLEM,
  customReviewRows,
  duplicateLookup,
  duplicateMissing,
  EXPERIENCE_PROBLEM,
  experienceText,
  firstFailingStep,
  firstStepWithFieldError,
  hasDuplicate,
  isEmailShape,
  LAST_CANDIDATE_WIZARD_STEP,
  stepDuplicateLookup,
  stepOfField,
  stepProblems,
  TWO_WHEELER_VALUE,
  twoWheelerOf,
  type CandidateChoices,
  type CandidateWizardValues,
  type TwoWheeler,
} from "./candidate-wizard";
import type { CustomBody } from "@/lib/custom-fields";
import { experienceToMonths } from "./format";

const reader = (typed: Record<string, string>) => (name: string) => (typed[name] ?? "").trim();

const NO_CHOICE: CandidateChoices = { gender: "unknown", source: "unknown", twoWheeler: "unknown" };

/** Every input of the form filled. */
const FULL = {
  name: "Deepa",
  phone: "98765 43210",
  email: "deepa@example.com",
  currentCompany: "Deepa Textiles Pvt Ltd",
  expYears: "2",
  expMonths: "6",
  currentCtc: "450000",
  expectedCtc: "550000.50",
  noticePeriodDays: "30",
  currentLocation: "Pune",
  education: "B.Com",
  skills: "Tally, GST filing",
  dateOfBirth: "1995-03-10",
  sector: "Retail",
  cvSharedWith: "Deepa Staffing",
  notes: "Call after 6 pm",
  vendorRemark: "Round 1 on Monday",
};

const values = (typed: Record<string, string>, over: Partial<CandidateWizardValues> = {}): CandidateWizardValues => ({
  text: reader(typed),
  customErrors: {},
  resumeProblem: null,
  today: "2026-11-27",
  ...over,
});

/**
 * The body `candidate-form-sheet.tsx` built before T-2378, copied as it was (the vendor flag is `candidate?.vendor`,
 * `live` the agency's custom fields): the wizard and the sheet must still send exactly this.
 */
function oldSheetBody(
  text: (name: string) => string,
  state: { gender: CandidateGender | "unknown"; source: CandidateSource | "unknown"; twoWheeler: TwoWheeler },
  live: number,
  custom: CustomBody,
  vendor: boolean,
) {
  return {
    name: text("name"),
    phone: text("phone"),
    email: text("email") || null,
    currentCompany: text("currentCompany") || null,
    experienceMonths: experienceToMonths(text("expYears"), text("expMonths")),
    currentCtcPaise: rupeeInputToPaise(text("currentCtc")),
    expectedCtcPaise: rupeeInputToPaise(text("expectedCtc")),
    noticePeriodDays: wholeOrNull(text("noticePeriodDays")),
    currentLocation: text("currentLocation") || null,
    education: text("education") || null,
    skills: text("skills") || null,
    dateOfBirth: text("dateOfBirth") || null,
    gender: state.gender === "unknown" ? null : state.gender,
    sector: text("sector") || null,
    ...(vendor ? {} : { source: state.source === "unknown" ? null : state.source }),
    cvSharedWith: text("cvSharedWith") || null,
    ownsTwoWheeler: { unknown: null, yes: true, no: false }[state.twoWheeler],
    notes: text("notes") || null,
    ...(live > 0 ? { customFields: custom } : {}),
    ...(vendor ? { vendorRemark: text("vendorRemark") || null } : {}),
  };
}

describe("CANDIDATE_WIZARD_STEPS", () => {
  it("has three field steps and a review step that holds no field", () => {
    expect(CANDIDATE_WIZARD_STEPS.map((s) => s.key)).toEqual(["candidate", "profile", "source", "review"]);
    expect(LAST_CANDIDATE_WIZARD_STEP).toBe(3);
    expect(CANDIDATE_WIZARD_STEPS[3].fields).toEqual([]);
    expect(Object.keys(CANDIDATE_STEP_SUBTITLE).toSorted()).toEqual(["candidate", "profile", "review", "source"]);
  });

  it("puts every property the add form sends, and the resume, in exactly one step", () => {
    const body = candidateBody(reader(FULL), { gender: "FEMALE", source: "REFERRAL", twoWheeler: "yes" }, { f1: "x" });
    const sent = [...Object.keys(body ?? {}), "resume"].toSorted();
    const inSteps = CANDIDATE_WIZARD_STEPS.flatMap((s) => [...s.fields]);
    expect(inSteps.toSorted()).toEqual(sent);
    expect(new Set(inSteps).size).toBe(inSteps.length);
  });

  it("keeps who and contact on step 1, the profile and custom fields on step 2, source and resume on step 3", () => {
    expect(CANDIDATE_WIZARD_STEPS[0].fields).toEqual(["name", "phone", "email", "dateOfBirth", "gender"]);
    expect(CANDIDATE_WIZARD_STEPS[1].fields).toEqual(["currentCompany", "experienceMonths", "education", "skills", "sector", "currentLocation", "noticePeriodDays", "ownsTwoWheeler", "currentCtcPaise", "expectedCtcPaise", "customFields"]);
    expect(CANDIDATE_WIZARD_STEPS[2].fields).toEqual(["source", "cvSharedWith", "notes", "resume"]);
  });
});

describe("stepOfField and firstStepWithFieldError", () => {
  it.each([
    ["name", 0],
    ["phone", 0],
    ["gender", 0],
    ["experienceMonths", 1],
    ["currentCtcPaise", 1],
    ["customFields", 1],
    ["customFields.f1", 1],
    ["source", 2],
    ["resume", 2],
  ])("finds %s on step %i", (name, step) => {
    expect(stepOfField(name)).toBe(step);
  });

  it("knows no step for a property the form does not send", () => {
    expect(stepOfField("ownerId")).toBeNull();
    expect(stepOfField("vendorRemark")).toBeNull();
    expect(stepOfField("")).toBeNull();
  });

  it("gives the earliest step the API refused a field on, or null", () => {
    expect(firstStepWithFieldError({ notes: ["Too long."], "customFields.f1": ["Pick a listed option."] })).toBe(1);
    expect(firstStepWithFieldError({ source: ["x"], phone: ["x"] })).toBe(0);
    expect(firstStepWithFieldError({ unknown: ["x"] })).toBeNull();
    expect(firstStepWithFieldError({})).toBeNull();
  });
});

describe("twoWheelerOf", () => {
  it("maps the stored value to the select and back", () => {
    expect(twoWheelerOf(true)).toBe("yes");
    expect(twoWheelerOf(false)).toBe("no");
    expect(twoWheelerOf(null)).toBe("unknown");
    expect(twoWheelerOf(undefined)).toBe("unknown");
    expect(TWO_WHEELER_VALUE).toEqual({ unknown: null, yes: true, no: false });
  });
});

describe("candidateBody", () => {
  it("sends only name and phone with everything else cleared for the smallest candidate", () => {
    expect(candidateBody(reader({ name: " Deepa ", phone: "9876543210" }), NO_CHOICE, null)).toEqual({
      name: "Deepa",
      phone: "9876543210",
      email: null,
      currentCompany: null,
      experienceMonths: null,
      currentCtcPaise: null,
      expectedCtcPaise: null,
      noticePeriodDays: null,
      currentLocation: null,
      education: null,
      skills: null,
      dateOfBirth: null,
      gender: null,
      sector: null,
      source: null,
      cvSharedWith: null,
      ownsTwoWheeler: null,
      notes: null,
    });
  });

  it("sends every field typed, money in paise and experience in months", () => {
    const body = candidateBody(reader(FULL), { gender: "FEMALE", source: "REFERRAL", twoWheeler: "no" }, { f1: 4, f2: null });
    expect(body).toEqual({
      name: "Deepa",
      phone: "98765 43210",
      email: "deepa@example.com",
      currentCompany: "Deepa Textiles Pvt Ltd",
      experienceMonths: 30,
      currentCtcPaise: 45_000_000,
      expectedCtcPaise: 55_000_050,
      noticePeriodDays: 30,
      currentLocation: "Pune",
      education: "B.Com",
      skills: "Tally, GST filing",
      dateOfBirth: "1995-03-10",
      gender: "FEMALE",
      sector: "Retail",
      source: "REFERRAL",
      cvSharedWith: "Deepa Staffing",
      ownsTwoWheeler: false,
      notes: "Call after 6 pm",
      customFields: { f1: 4, f2: null },
    });
    expect(body).not.toHaveProperty("vendorRemark");
  });

  it("leaves customFields out when the agency has no live field and sends an empty object when it has only empty ones", () => {
    expect(candidateBody(reader(FULL), NO_CHOICE, null)).not.toHaveProperty("customFields");
    expect(candidateBody(reader(FULL), NO_CHOICE, {})).toHaveProperty("customFields", {});
  });

  it("keeps zero rupees and zero months as zero, not empty", () => {
    const body = candidateBody(reader({ name: "Deepa", phone: "9876543210", expYears: "0", expMonths: "0", currentCtc: "0", noticePeriodDays: "0" }), NO_CHOICE, null);
    expect(body).toMatchObject({ experienceMonths: 0, currentCtcPaise: 0, expectedCtcPaise: null, noticePeriodDays: 0 });
  });

  it.each([
    ["experience over 50 years", { expYears: "51" }],
    ["experience that is not whole", { expYears: "2.5" }],
    ["a current CTC that is not an amount", { currentCtc: "4 lakh" }],
    ["an expected CTC with three decimals", { expectedCtc: "450000.505" }],
  ])("is null for %s", (_name, typed) => {
    expect(candidateBody(reader({ name: "Deepa", phone: "9876543210", ...typed }), NO_CHOICE, null)).toBeNull();
  });

  it("for a vendor's candidate sends no source and carries the vendor remark, empty as null", () => {
    const body = candidateBody(reader(FULL), { gender: "unknown", source: "VENDOR", twoWheeler: "unknown" }, null, { vendor: true });
    expect(body).not.toHaveProperty("source");
    expect(body).toHaveProperty("vendorRemark", "Round 1 on Monday");
    expect(candidateBody(reader({ name: "Deepa", phone: "9876543210" }), NO_CHOICE, null, { vendor: true })).toHaveProperty("vendorRemark", null);
  });

  it("equals the body the sheet built before the wizard, for every combination of choices, custom fields and vendor", () => {
    const typedCases: Record<string, string>[] = [FULL, { name: "Deepa", phone: "9876543210" }, { ...FULL, email: "  ", expYears: "", expMonths: "11", currentCtc: "₹4,50,000", notes: "" }, {}];
    const customCases: { live: number; custom: CustomBody }[] = [
      { live: 0, custom: {} },
      { live: 2, custom: { f1: "Night shift", f2: null } },
      { live: 1, custom: { f1: true } },
    ];
    let compared = 0;
    for (const typed of typedCases) {
      for (const gender of ["unknown", ...CANDIDATE_GENDERS] as const) {
        for (const source of ["unknown", ...CANDIDATE_SOURCES] as const) {
          for (const twoWheeler of ["unknown", "yes", "no"] as const) {
            for (const { live, custom } of customCases) {
              for (const vendor of [false, true]) {
                const text = reader(typed);
                const state = { gender, source, twoWheeler };
                expect(candidateBody(text, state, live > 0 ? custom : null, { vendor })).toEqual(oldSheetBody(text, state, live, custom, vendor));
                compared += 1;
              }
            }
          }
        }
      }
    }
    expect(compared).toBe(4 * 4 * 7 * 3 * 3 * 2);
  });
});

describe("stepProblems", () => {
  it("asks for the name and the mobile number on step 1 and nothing else", () => {
    expect(stepProblems(0, values({}))).toEqual({ name: "Enter the full name.", phone: "Enter the mobile number." });
    expect(stepProblems(0, values({ name: "   ", phone: "  " }))).toEqual({ name: "Enter the full name.", phone: "Enter the mobile number." });
    expect(stepProblems(0, values({ name: "Deepa", phone: "9876543210" }))).toEqual({});
  });

  it.each(["98765", "1234567890", "abcdefghij", "98765432101"])("refuses the mobile number %s with the shared sentence", (phone) => {
    expect(stepProblems(0, values({ name: "Deepa", phone }))).toEqual({ phone: PHONE_MESSAGE });
  });

  it.each(["9876543210", "+91 98765 43210", "098765 43210", "(98765) 43210"])("takes the mobile number %s", (phone) => {
    expect(stepProblems(0, values({ name: "Deepa", phone }))).toEqual({});
  });

  it("checks the email only when one is typed", () => {
    const ok = { name: "Deepa", phone: "9876543210" };
    expect(stepProblems(0, values({ ...ok, email: "deepa@example" }))).toEqual({ email: "Enter a valid email address." });
    expect(stepProblems(0, values({ ...ok, email: "deepa example@x.in" }))).toEqual({ email: "Enter a valid email address." });
    expect(stepProblems(0, values({ ...ok, email: "deepa@example.com" }))).toEqual({});
  });

  it("refuses a date of birth after today in India and takes today", () => {
    const ok = { name: "Deepa", phone: "9876543210" };
    expect(stepProblems(0, values({ ...ok, dateOfBirth: "2026-11-28" }))).toEqual({ dateOfBirth: "The date of birth cannot be in the future." });
    expect(stepProblems(0, values({ ...ok, dateOfBirth: "2026-11-27" }))).toEqual({});
    expect(stepProblems(0, values({ ...ok, dateOfBirth: "1995-03-10" }))).toEqual({});
  });

  it("passes an empty profile step: nothing on it is required", () => {
    expect(stepProblems(1, values({}))).toEqual({});
  });

  it("refuses experience and CTC figures the body cannot hold, by input id", () => {
    expect(stepProblems(1, values({ expYears: "51", currentCtc: "abc", expectedCtc: "1.234" }))).toEqual({
      expYears: EXPERIENCE_PROBLEM,
      currentCtc: CTC_PROBLEM,
      expectedCtc: CTC_PROBLEM,
    });
    expect(stepProblems(1, values({ expYears: "50", expMonths: "0", currentCtc: "0", expectedCtc: "450000.50" }))).toEqual({});
    expect(stepProblems(1, values({ expYears: "50", expMonths: "1" }))).toEqual({ expYears: EXPERIENCE_PROBLEM });
  });

  it("keeps the notice period a whole number of days from 0 to 365", () => {
    expect(stepProblems(1, values({ noticePeriodDays: "0" }))).toEqual({});
    expect(stepProblems(1, values({ noticePeriodDays: "365" }))).toEqual({});
    expect(stepProblems(1, values({ noticePeriodDays: "366" }))).toEqual({ noticePeriodDays: "The notice period can be at most 365 days." });
    expect(stepProblems(1, values({ noticePeriodDays: "-1" }))).toEqual({ noticePeriodDays: "Enter the notice period in whole days." });
    expect(stepProblems(1, values({ noticePeriodDays: "1.5" }))).toEqual({ noticePeriodDays: "Enter the notice period in whole days." });
  });

  it("shows a custom field's problem on the profile step under customFields.<id>, and skips an empty one", () => {
    expect(stepProblems(1, values({}, { customErrors: { f1: "Enter a number for Height.", f2: "" } }))).toEqual({ "customFields.f1": "Enter a number for Height." });
    expect(stepProblems(0, values({ name: "Deepa", phone: "9876543210" }, { customErrors: { f1: "Enter a number for Height." } }))).toEqual({});
  });

  it("shows a wrong resume file on step 3 only", () => {
    const wrong = { resumeProblem: "The file is larger than 2 MB." };
    expect(stepProblems(2, values({}, wrong))).toEqual({ resume: "The file is larger than 2 MB." });
    expect(stepProblems(1, values({}, wrong))).toEqual({});
    expect(stepProblems(2, values({}))).toEqual({});
  });

  it("checks nothing on the review step or a step that is not there", () => {
    expect(stepProblems(3, values({}))).toEqual({});
    expect(stepProblems(9, values({}))).toEqual({});
  });
});

describe("firstFailingStep and candidateReviewMissing", () => {
  it("is null and lists nothing when every step passes", () => {
    const ok = values({ name: "Deepa", phone: "9876543210" });
    expect(firstFailingStep(ok)).toBeNull();
    expect(candidateReviewMissing(ok)).toEqual([]);
  });

  it("gives the first step with a problem, though later steps fail too", () => {
    const bad = values({ phone: "9876543210", currentCtc: "abc" }, { resumeProblem: "Choose a PDF, DOC or DOCX file." });
    expect(firstFailingStep(bad)).toEqual({ step: 0, problems: { name: "Enter the full name." } });
    expect(candidateReviewMissing(bad)).toEqual(["Candidate: Enter the full name.", `Profile: ${CTC_PROBLEM}`, "Source: Choose a PDF, DOC or DOCX file."]);
  });

  it("finds a problem on a later step when the first passes", () => {
    expect(firstFailingStep(values({ name: "Deepa", phone: "9876543210", expYears: "99" }))).toEqual({ step: 1, problems: { expYears: EXPERIENCE_PROBLEM } });
    expect(firstFailingStep(values({ name: "Deepa", phone: "9876543210" }, { resumeProblem: "Too big." }))).toEqual({ step: 2, problems: { resume: "Too big." } });
  });
});

describe("isEmailShape and duplicateLookup (T-2395)", () => {
  it.each(["deepa@example.com", "d.r+1@mail.example.co.in"])("takes %s", (email) => {
    expect(isEmailShape(email)).toBe(true);
  });

  it.each(["bad", "deepa@", "deepa@example", "@example.com", "deepa @example.com", "deepa@@example.com", "deepa@example.", ""])("refuses the half-typed %j", (email) => {
    expect(isEmailShape(email)).toBe(false);
  });

  it("is the shared email rule (T-2441): spaces around a typed address are ignored", () => {
    for (const email of ["deepa@example.com", " deepa@example.com ", "deepa@example"]) {
      expect(isEmailShape(email)).toBe(isEmail(email));
    }
    expect(isEmailShape("  deepa@example.com  ")).toBe(true);
  });

  it("asks nothing for an empty or half-typed email, so the API never answers 400", () => {
    expect(duplicateLookup("email", "")).toBeNull();
    expect(duplicateLookup("email", "   ")).toBeNull();
    expect(duplicateLookup("email", "bad")).toBeNull();
    expect(duplicateLookup("email", "deepa@example")).toBeNull();
  });

  it("asks for a valid email, trimmed", () => {
    expect(duplicateLookup("email", "  deepa@example.com ")).toEqual({ email: "deepa@example.com" });
  });

  it("asks nothing for an empty or half-typed mobile number", () => {
    expect(duplicateLookup("phone", "")).toBeNull();
    expect(duplicateLookup("phone", "98765")).toBeNull();
    expect(duplicateLookup("phone", "12345678901234")).toBeNull();
  });

  it("asks for a mobile number the form accepts, as typed", () => {
    expect(duplicateLookup("phone", "9876543210")).toEqual({ phone: "9876543210" });
    expect(duplicateLookup("phone", " +91 98765 43210 ")).toEqual({ phone: "+91 98765 43210" });
  });

  it("agrees with the step check: what the step refuses is never looked up", () => {
    for (const email of ["bad", "deepa@example", "deepa@example.com"]) {
      const refused = stepProblems(0, values({ name: "Deepa", phone: "9876543210", email })).email !== undefined;
      expect(duplicateLookup("email", email) === null).toBe(refused);
    }
  });
});

describe("stepDuplicateLookup, hasDuplicate and duplicateMissing (T-2395)", () => {
  const text = (fields: Record<string, string>) => (name: string) => fields[name] ?? "";

  it("looks up the phone alone when no email is typed, and both otherwise", () => {
    expect(stepDuplicateLookup(text({ phone: "9876543210" }))).toEqual({ phone: "9876543210" });
    expect(stepDuplicateLookup(text({ phone: "9876543210", email: "deepa@example.com" }))).toEqual({ phone: "9876543210", email: "deepa@example.com" });
  });

  it("blocks for a taken phone or email and for nothing else", () => {
    expect(hasDuplicate({})).toBe(false);
    expect(hasDuplicate({ phone: undefined, email: undefined })).toBe(false);
    expect(hasDuplicate({ phone: "Deepa (CAND-0001) already has this phone number." })).toBe(true);
    expect(hasDuplicate({ email: "Another recruiter already has a candidate with this email." })).toBe(true);
  });

  it("names the taken values on the review as the Candidate step's", () => {
    expect(duplicateMissing({})).toEqual([]);
    expect(duplicateMissing({ phone: "Deepa (CAND-0001) already has this phone number.", email: "Another recruiter already has a candidate with this email." })).toEqual([
      "Candidate: Deepa (CAND-0001) already has this phone number.",
      "Candidate: Another recruiter already has a candidate with this email.",
    ]);
  });
});

describe("experienceText", () => {
  it.each([
    [null, null],
    [undefined, null],
    [0, "Fresher"],
    [1, "1 month"],
    [11, "11 months"],
    [12, "1 year"],
    [13, "1 year 1 month"],
    [30, "2 years 6 months"],
    [600, "50 years"],
  ])("prints %s months as %s", (months, text) => {
    expect(experienceText(months)).toBe(text);
  });
});

describe("customReviewRows", () => {
  const field = (id: string, label: string, type: CandidateField["type"]) => ({ id, label, type, options: [], hint: null, entity: "CANDIDATE", sortOrder: 0, required: false, hiddenFromRoles: [], requiredAtSubmission: false, askOnApplicationForms: false }) as CandidateField;
  const fields = [field("f1", "Height (cm)", "NUMBER"), field("f2", "Night shift", "BOOLEAN"), field("f3", "Languages", "TEXT")];

  it("prints each live field's value, empty and missing as null", () => {
    expect(customReviewRows(fields, { f1: 172, f2: false, f3: null })).toEqual([
      { label: "Height (cm)", value: "172" },
      { label: "Night shift", value: "No" },
      { label: "Languages", value: null },
    ]);
    expect(customReviewRows(fields, { f2: true })).toEqual([
      { label: "Height (cm)", value: null },
      { label: "Night shift", value: "Yes" },
      { label: "Languages", value: null },
    ]);
  });

  it("prints nothing typed when the values had errors (no body), and no rows without fields", () => {
    expect(customReviewRows(fields, undefined).map((r) => r.value)).toEqual([null, null, null]);
    expect(customReviewRows([], { f1: 1 })).toEqual([]);
  });
});

describe("candidateReviewFields, candidateReviewSections and candidateStepValue", () => {
  const full = candidateReviewFields(reader(FULL), { gender: "FEMALE", source: "WALK_IN", twoWheeler: "yes" }, { custom: [{ label: "Height (cm)", value: "172" }], resumeName: "deepa.pdf" });
  const empty = candidateReviewFields(reader({}), NO_CHOICE, { custom: [], resumeName: null });

  it("reads the form as typed", () => {
    expect(full).toMatchObject({ name: "Deepa", phone: "98765 43210", experienceMonths: 30, currentCtcPaise: 45_000_000, expectedCtcPaise: 55_000_050, noticePeriodDays: 30, ownsTwoWheeler: true, gender: "FEMALE", source: "WALK_IN", resumeName: "deepa.pdf" });
    expect(empty).toMatchObject({ name: "", phone: "", email: null, experienceMonths: null, currentCtcPaise: null, noticePeriodDays: null, ownsTwoWheeler: null, gender: null, source: null, resumeName: null });
  });

  it("reads a figure the checks refuse as not stated instead of a wrong number", () => {
    const bad = candidateReviewFields(reader({ expYears: "99", currentCtc: "abc", noticePeriodDays: "1.5" }), NO_CHOICE, { custom: [], resumeName: null });
    expect(bad).toMatchObject({ experienceMonths: null, currentCtcPaise: null, noticePeriodDays: null });
  });

  it("gives one card per field step, each opening its step, with every field of the step as a row", () => {
    const sections = candidateReviewSections(full);
    expect(sections.map((s) => [s.key, s.step, s.title])).toEqual([
      ["candidate", 0, "Candidate"],
      ["profile", 1, "Profile"],
      ["source", 2, "Source and resume"],
    ]);
    expect(sections[0]?.rows).toEqual([
      { label: "Full name", value: "Deepa" },
      { label: "Mobile number", value: "98765 43210" },
      { label: "Email", value: "deepa@example.com" },
      { label: "Date of birth", value: "10 Mar 1995" },
      { label: "Gender", value: "Female" },
    ]);
    expect(sections[1]?.rows.map((r) => r.label)).toEqual(["Current company", "Experience", "Education", "Skills", "Sector", "Current location", "Notice period", "Owns a two-wheeler", "Current CTC", "Expected CTC", "Height (cm)"]);
    const profile = Object.fromEntries((sections[1]?.rows ?? []).map((r) => [r.label, r.value]));
    expect(profile).toMatchObject({ Experience: "2 years 6 months", "Notice period": "30 days", "Owns a two-wheeler": "Yes", "Height (cm)": "172" });
    expect(profile["Current CTC"]).toMatch(/4,50,000.* a year$/);
    expect(profile["Expected CTC"]).toMatch(/5,50,000\.5.* a year$/);
    expect(sections[2]?.rows).toEqual([
      { label: "Source", value: "Walk-in" },
      { label: "CV shared with", value: "Deepa Staffing" },
      { label: "Notes", value: "Call after 6 pm" },
      { label: "Resume", value: "deepa.pdf" },
    ]);
  });

  it("leaves every row of an empty form as null, for Not stated", () => {
    const rows = candidateReviewSections(empty).flatMap((s) => s.rows);
    expect(rows.every((r) => r.value === null)).toBe(true);
    expect(candidateReviewSections({ ...empty, ownsTwoWheeler: false, noticePeriodDays: 0, currentCtcPaise: 0 })[1]?.rows.filter((r) => r.value !== null).map((r) => r.label)).toEqual(["Notice period", "Owns a two-wheeler", "Current CTC"]);
  });

  it("shows the name, the experience and location, and the source under the done tabs", () => {
    expect([0, 1, 2, 3].map((i) => candidateStepValue(i, full))).toEqual(["Deepa", "2 years 6 months, Pune", "Walk-in", null]);
    expect([0, 1, 2, 3].map((i) => candidateStepValue(i, empty))).toEqual([null, null, null, null]);
    expect(candidateStepValue(1, { ...empty, currentLocation: "Pune" })).toBe("Pune");
    expect(candidateStepValue(1, { ...empty, experienceMonths: 0 })).toBe("Fresher");
    expect(candidateStepValue(0, { ...empty, name: "   " })).toBeNull();
  });
});

describe("candidate hrefs", () => {
  it("links the add page and the list, with a saved candidate open", () => {
    expect(candidateNewHref).toBe("/candidates/new");
    expect(candidateListHref()).toBe("/candidates");
    expect(candidateListHref("0f8fad5b-d9cb-469f-a165-70867728950e")).toBe("/candidates?candidate=0f8fad5b-d9cb-469f-a165-70867728950e");
    expect(candidateListHref("a b&c")).toBe("/candidates?candidate=a%20b%26c");
  });
});

describe("candidate status on Source and resume (T-2442)", () => {
  it("adds the status problems to step 3 only", () => {
    const status = { requirement: "Choose a requirement." };
    expect(stepProblems(2, values({}, { status }))).toEqual(status);
    expect(stepProblems(0, values({ name: "Deepa", phone: "9876543210" }, { status }))).toEqual({});
    expect(stepProblems(1, values({}, { status }))).toEqual({});
  });

  it("keeps the resume problem next to the status problems", () => {
    expect(stepProblems(2, values({}, { resumeProblem: "Too big.", status: { statusReason: "Give a reason for Not interested." } }))).toEqual({
      resume: "Too big.",
      statusReason: "Give a reason for Not interested.",
    });
  });

  it("blocks Add candidate on step 3 when the status is not complete", () => {
    expect(firstFailingStep(values({ name: "Deepa", phone: "9876543210" }, { status: { requirement: "Choose a requirement." } }))).toEqual({
      step: 2,
      problems: { requirement: "Choose a requirement." },
    });
  });

  it("puts the status rows at the end of the Source and resume card, and none when left out", () => {
    const rows = [{ label: "Status", value: "Interested (Call)" }];
    const withStatus = candidateReviewSections(candidateReviewFields(reader({}), NO_CHOICE, { custom: [], resumeName: null, status: rows }));
    expect(withStatus[2]?.rows.at(-1)).toEqual(rows[0]);
    const without = candidateReviewSections(candidateReviewFields(reader({}), NO_CHOICE, { custom: [], resumeName: null }));
    expect(without[2]?.rows.map((r) => r.label)).toEqual(["Source", "CV shared with", "Notes", "Resume"]);
  });
});
