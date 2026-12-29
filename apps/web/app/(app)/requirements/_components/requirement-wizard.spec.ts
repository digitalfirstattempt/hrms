import { describe, expect, it } from "vitest";
import { REQUIREMENT_FILLED_RULES } from "@fa/shared";
import {
  autoReopenOf,
  changedRequirementFields,
  confidentialOf,
  customProblems,
  firstStepOf,
  LAST_REQUIREMENT_STEP,
  MAX_OPENINGS,
  readRequirementForm,
  REQUIREMENT_WIZARD_STEPS,
  requirementHints,
  showClientNameOf,
  stepOfField,
  stepProblems,
  withProblem,
  withoutEditedProblem,
  descriptionPreview,
  REQUIREMENT_REVIEW_STEP,
  REQUIREMENT_STEP_SUBTITLE,
  requirementEditHref,
  requirementListHref,
  requirementNewHref,
  requirementReviewSections,
  requirementStepValue,
  reviewMissing,
  rupeesText,
  typedRange,
  type RequirementFormInput,
  type RequirementReviewInput,
} from "./requirement-wizard";
import type { Requirement } from "./queries";

/** A form with nothing typed but the required fields, as a Manager with every role-limited part shown. */
function input(text: Record<string, string> = {}, over: Partial<RequirementFormInput> = {}): RequirementFormInput {
  const typed: Record<string, string> = { title: "Customer support executive", openings: "3", ...text };
  return {
    editing: null,
    clientId: "client-1",
    text: (name) => typed[name] ?? "",
    status: "OPEN",
    priority: "MEDIUM",
    filledRule: "OFF",
    autoReopen: true,
    gender: "ANY",
    salaryBasis: "MONTHLY_CTC",
    confidential: true,
    feeCtcBasis: null,
    slabRows: [],
    publish: false,
    description: "",
    requesting: false,
    reason: "",
    jdFileProblem: null,
    withCommercials: true,
    canPublish: true,
    customFields: [],
    customTexts: {},
    ...over,
  };
}

const problemsOf = (i: RequirementFormInput) => {
  const result = readRequirementForm(i);
  return "problems" in result ? result.problems : {};
};
const fieldsOf = (i: RequirementFormInput) => {
  const result = readRequirementForm(i);
  if (!("fields" in result)) throw new Error(`expected a body, got ${JSON.stringify(result.problems)}`);
  return result.fields;
};

/** Every field of the old single form, by the API property (or check key) it shows errors for. */
const FORM_FIELDS = [
  "customFields",
  "clientId",
  "title",
  "openings",
  "location",
  "status",
  "reason",
  "priority",
  "filledRule",
  "autoReopen",
  "showClientName",
  "publishOnWebsite",
  "feePaise",
  "experienceMinYears",
  "experienceMaxYears",
  "salaryMinPaise",
  "salaryMaxPaise",
  "salaryBasis",
  "qualification",
  "industry",
  "ageMin",
  "ageMax",
  "gender",
  "feePercentBp",
  "replacementDays",
  "feeCtcBasis",
  "paymentTermsDays",
  "feeSlabs",
  "description",
  "jdFile",
  "userIds",
  "vendorIds",
];

describe("REQUIREMENT_WIZARD_STEPS", () => {
  it("has the three steps of spec R-6 in order", () => {
    expect(REQUIREMENT_WIZARD_STEPS.map((s) => s.label)).toEqual(["Client & role", "Candidate profile", "Commercials & sharing"]);
    expect(LAST_REQUIREMENT_STEP).toBe(2);
  });

  it("puts every field of the form in exactly one step, and nothing else", () => {
    const all = REQUIREMENT_WIZARD_STEPS.flatMap((s) => [...s.fields] as string[]);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...FORM_FIELDS].sort());
  });

  it("puts each field where the task says", () => {
    for (const name of ["clientId", "title", "openings", "location", "priority", "status", "reason"]) expect(stepOfField(name)).toBe(0);
    for (const name of ["experienceMinYears", "salaryMaxPaise", "qualification", "ageMin", "gender", "industry", "description", "jdFile"]) {
      expect(stepOfField(name)).toBe(1);
    }
    for (const name of ["feePaise", "feePercentBp", "feeSlabs", "showClientName", "publishOnWebsite", "paymentTermsDays", "userIds", "vendorIds"]) expect(stepOfField(name)).toBe(2);
  });

  it("maps every key of a full request body to a step", () => {
    const body = { clientId: "c", ...fieldsOf(input({ replacementDays: "30" }, { canPublish: true, withCommercials: true })) };
    for (const key of Object.keys(body)) expect(stepOfField(key), key).not.toBeNull();
  });
});

describe("stepOfField and firstStepOf", () => {
  it("reads a nested API property by its list", () => {
    expect(stepOfField("feeSlabs.1.flatPaise")).toBe(2);
    expect(stepOfField("unknown")).toBeNull();
    expect(stepOfField("")).toBeNull();
  });

  it("finds the earliest step among names and ignores unknown ones", () => {
    expect(firstStepOf(["feePaise", "ageMax", "title"])).toBe(0);
    expect(firstStepOf(["feePaise", "ageMax"])).toBe(1);
    expect(firstStepOf(["feeSlabs.0.basisPoints"])).toBe(2);
    expect(firstStepOf(["unknown"])).toBeNull();
    expect(firstStepOf([])).toBeNull();
  });
});

describe("stepProblems (Continue checks only the step shown)", () => {
  const problems = { title: "a", ageMin: "b", feePaise: "c", unknown: "d" };

  it("keeps only the step's own problems", () => {
    expect(stepProblems(0, problems)).toEqual({ title: "a" });
    expect(stepProblems(1, problems)).toEqual({ ageMin: "b" });
    expect(stepProblems(2, problems)).toEqual({ feePaise: "c" });
    expect(stepProblems(0, {})).toEqual({});
  });

  it("lets step 1 continue while a later step is still wrong", () => {
    const all = problemsOf(input({ fee: "abc", ageMin: "5" }));
    expect(Object.keys(all).sort()).toEqual(["ageMin", "feePaise"]);
    expect(stepProblems(0, all)).toEqual({});
  });
});

describe("withProblem", () => {
  it("sets, replaces and clears one problem", () => {
    expect(withProblem({}, "jdFile", "Too big.")).toEqual({ jdFile: "Too big." });
    expect(withProblem({ jdFile: "Old.", title: "t" }, "jdFile", "New.")).toEqual({ title: "t", jdFile: "New." });
    expect(withProblem({ jdFile: "Old.", title: "t" }, "jdFile", null)).toEqual({ title: "t" });
    expect(withProblem({}, "jdFile", null)).toEqual({});
  });
});

describe("withoutEditedProblem", () => {
  it("drops the edited field's problem and keeps the rest", () => {
    expect(withoutEditedProblem({ title: "Enter the job title.", openings: "x" }, "title")).toEqual({ openings: "x" });
  });

  it("drops a range's message from either end", () => {
    const range = { experienceMaxYears: "The maximum experience cannot be below the minimum.", title: "t" };
    expect(withoutEditedProblem(range, "experienceMaxYears")).toEqual({ title: "t" });
    expect(withoutEditedProblem(range, "experienceMinYears")).toEqual({ title: "t" });
    expect(withoutEditedProblem({ ageMax: "a", ageMin: "b" }, "ageMin")).toEqual({});
  });

  it("maps the rupee and percent boxes to the keys their problems use", () => {
    expect(withoutEditedProblem({ salaryMaxPaise: "s" }, "salaryMin")).toEqual({});
    expect(withoutEditedProblem({ salaryMinPaise: "s" }, "salaryMax")).toEqual({});
    expect(withoutEditedProblem({ feePaise: "f", feePercentBp: "p" }, "fee")).toEqual({ feePercentBp: "p" });
    expect(withoutEditedProblem({ feePercentBp: "p" }, "feePercent")).toEqual({});
  });

  it("returns the same object when the field had no problem, and handles none at all", () => {
    const problems = { title: "t" };
    expect(withoutEditedProblem(problems, "industry")).toBe(problems);
    const none = {};
    expect(withoutEditedProblem(none, "salaryMin")).toBe(none);
  });
});

describe("readRequirementForm checks (same rules as the single form)", () => {
  it("asks for a client, a title and openings on an empty add form", () => {
    expect(problemsOf(input({ title: "", openings: "" }, { clientId: null }))).toEqual({
      clientId: "Choose a client.",
      title: "Enter the job title.",
      openings: `Enter openings from 1 to ${MAX_OPENINGS}.`,
    });
  });

  it("needs no client when editing, and a blank title counts as missing", () => {
    expect(problemsOf(input({ title: "   " }, { editing: { status: "OPEN" }, clientId: null }))).toEqual({ title: "Enter the job title." });
  });

  it("takes openings from 1 to the maximum as whole numbers only", () => {
    for (const openings of ["1", String(MAX_OPENINGS)]) expect(problemsOf(input({ openings }))).toEqual({});
    for (const openings of ["0", String(MAX_OPENINGS + 1), "2.5", "-1", "abc", ""]) {
      expect(Object.keys(problemsOf(input({ openings })))).toEqual(["openings"]);
    }
  });

  it("needs a reason only for a status request", () => {
    expect(problemsOf(input({}, { editing: { status: "OPEN" }, requesting: true, reason: "  " }))).toEqual({ reason: "Give a reason for the request." });
    expect(problemsOf(input({}, { editing: { status: "OPEN" }, requesting: true, reason: "Client paused" }))).toEqual({});
    expect(problemsOf(input({}, { requesting: false, reason: "" }))).toEqual({});
  });

  it("refuses a fee that is not rupees and takes an empty or zero fee", () => {
    expect(problemsOf(input({ fee: "25k" }))).toEqual({ feePaise: "Enter the fee in rupees, like 25000 or 25000.50." });
    expect(problemsOf(input({ fee: "" }))).toEqual({});
    expect(fieldsOf(input({ fee: "0" })).feePaise).toBe(0);
    expect(fieldsOf(input({ fee: "25000.50" })).feePaise).toBe(2500050);
  });

  it("passes the JD checks through by API property", () => {
    expect(problemsOf(input({ experienceMinYears: "61", ageMax: "13", salaryMin: "x" }))).toEqual({
      experienceMinYears: "Enter whole years from 0 to 60.",
      ageMax: "Enter an age from 14 to 100.",
      salaryMinPaise: "Enter rupees, like 25000.",
    });
    expect(problemsOf(input({ ageMin: "40", ageMax: "30" }))).toEqual({ ageMax: "The maximum age cannot be below the minimum." });
  });

  it("checks the commercials and slabs only for a fee role", () => {
    const bad = { feePercent: "101", paymentTermsDays: "x" };
    const slabRows = [{ upTo: "", kind: "FLAT" as const, value: "" }];
    expect(Object.keys(problemsOf(input(bad, { slabRows }))).sort()).toEqual(["feePercentBp", "feeSlabs", "paymentTermsDays"]);
    expect(problemsOf(input(bad, { slabRows, withCommercials: false }))).toEqual({});
  });

  it("carries the JD file's problem", () => {
    expect(problemsOf(input({}, { jdFileProblem: "Choose a PDF, DOC or DOCX file." }))).toEqual({ jdFile: "Choose a PDF, DOC or DOCX file." });
  });
});

describe("readRequirementForm body (identical to the single form's request)", () => {
  const typed = {
    title: "Customer support executive",
    openings: "3",
    location: "Pune",
    fee: "25000",
    experienceMinYears: "1",
    experienceMaxYears: "4",
    salaryMin: "15000",
    salaryMax: "25000",
    qualification: "Graduate",
    ageMin: "20",
    ageMax: "35",
    industry: "Telecom",
    feePercent: "8.33",
    replacementDays: "",
    paymentTermsDays: "45",
  };
  const choices = {
    status: "OPEN",
    priority: "HIGH",
    filledRule: "OFF",
    autoReopen: true,
    gender: "FEMALE",
    salaryBasis: "MONTHLY_CTC",
    confidential: false,
    feeCtcBasis: "ANNUAL_CTC",
    slabRows: [{ upTo: "", kind: "PERCENT", value: "8.33" }],
    publish: true,
    description: "  Night shift, Hindi and English  ",
  } as const;

  it("builds the create body for a fee role who may publish (blank replacement days left out)", () => {
    expect(fieldsOf(input(typed, choices))).toStrictEqual({
      title: "Customer support executive",
      openings: 3,
      status: "OPEN",
      priority: "HIGH",
      filledRule: "OFF",
      autoReopen: true,
      location: "Pune",
      description: "Night shift, Hindi and English",
      feePaise: 2500000,
      experienceMinYears: 1,
      experienceMaxYears: 4,
      salaryMinPaise: 1500000,
      salaryMaxPaise: 2500000,
      qualification: "Graduate",
      ageMin: 20,
      ageMax: 35,
      industry: "Telecom",
      feePercentBp: 833,
      paymentTermsDays: 45,
      feeCtcBasis: "ANNUAL_CTC",
      feeSlabs: [{ upToCtcPaise: null, flatPaise: null, basisPoints: 833 }],
      gender: "FEMALE",
      salaryBasis: "MONTHLY_CTC",
      showClientName: true,
      publishOnWebsite: true,
    });
  });

  it("builds the create body for a role without fees or publishing (no commercials, no publish key)", () => {
    expect(fieldsOf(input({ title: "Driver", openings: "1" }, { withCommercials: false, canPublish: false, slabRows: [{ upTo: "", kind: "FLAT", value: "" }] }))).toStrictEqual({
      title: "Driver",
      openings: 1,
      status: "OPEN",
      priority: "MEDIUM",
      filledRule: "OFF",
      autoReopen: true,
      location: null,
      description: null,
      feePaise: null,
      experienceMinYears: null,
      experienceMaxYears: null,
      salaryMinPaise: null,
      salaryMaxPaise: null,
      qualification: null,
      ageMin: null,
      ageMax: null,
      industry: null,
      gender: "ANY",
      salaryBasis: "MONTHLY_CTC",
      showClientName: false,
    });
  });

  it("builds the edit body: blank replacement days and no slabs clear them", () => {
    const fields = fieldsOf(input({ ...typed, feePercent: "", paymentTermsDays: "" }, { ...choices, slabRows: [], editing: { status: "OPEN" } }));
    expect(fields).toMatchObject({ feePercentBp: null, replacementDays: null, paymentTermsDays: null, feeSlabs: null, feeCtcBasis: "ANNUAL_CTC" });
  });

  it("keeps the current status in the body when the change goes as a request", () => {
    const requested = input({}, { editing: { status: "OPEN" }, status: "ON_HOLD", requesting: true, reason: "Client paused" });
    expect(fieldsOf(requested).status).toBe("OPEN");
    expect(fieldsOf({ ...requested, requesting: false }).status).toBe("ON_HOLD");
  });

  it("trims the typed text", () => {
    const fields = fieldsOf(input({ title: "  Driver  ", location: "   ", qualification: "  " }));
    expect(fields).toMatchObject({ title: "Driver", location: null, qualification: null });
  });
});

describe("confidential client (spec R4)", () => {
  it("is the inverse of showClientName both ways", () => {
    expect(confidentialOf(false)).toBe(true);
    expect(confidentialOf(true)).toBe(false);
    expect(showClientNameOf(true)).toBe(false);
    expect(showClientNameOf(false)).toBe(true);
  });

  it("sends showClientName false when the switch is on and true when it is off", () => {
    expect(fieldsOf(input({}, { confidential: true })).showClientName).toBe(false);
    expect(fieldsOf(input({}, { confidential: false })).showClientName).toBe(true);
  });
});

describe("requirementHints", () => {
  it("tells the Owner a job fee applies at once", () => {
    const hints = requirementHints("BOSS");
    expect(hints).toHaveLength(3);
    expect(hints[0]).toContain("applies at once");
    expect(hints).toContain("Recruiters and vendors never see the client fee.");
  });

  it("tells a Manager or Accounts a job fee needs approval", () => {
    for (const role of ["MANAGER", "ACCOUNTS"] as const) {
      const hints = requirementHints(role);
      expect(hints[0]).toContain("needs the Owner's approval");
      expect(hints).toHaveLength(3);
    }
  });

  it("gives a role without fees only the confidential hint", () => {
    for (const role of ["TL", "RECRUITER"] as const) {
      expect(requirementHints(role)).toEqual(['A confidential client shows as "Confidential Client" to vendors and on the website.']);
    }
  });
});

/** The review reads the same input plus the client's name and the JD file chosen. */
const reviewInput = (text: Record<string, string> = {}, over: Partial<RequirementReviewInput> = {}): RequirementReviewInput => ({
  ...input(text),
  clientName: "Deepa Mills",
  jdFileName: null,
  ...over,
});
const rowsOf = (i: RequirementReviewInput, step: number) => Object.fromEntries((requirementReviewSections(i)[step]?.rows ?? []).map((r) => [r.label, r.value]));

describe("the full-page wizard steps (T-2386)", () => {
  it("puts the Review step after the three field steps", () => {
    expect(REQUIREMENT_REVIEW_STEP).toBe(3);
    expect(REQUIREMENT_REVIEW_STEP).toBe(LAST_REQUIREMENT_STEP + 1);
  });

  it("has a subtitle for every field step and the review", () => {
    expect(REQUIREMENT_WIZARD_STEPS.map((s) => REQUIREMENT_STEP_SUBTITLE[s.key])).toEqual(["Client, title and openings", "Who you are looking for", "Fee and who sees the job"]);
    expect(REQUIREMENT_STEP_SUBTITLE.review).toBe("Check everything, then save");
  });

  it("links the add page, an edit page and the list with a requirement open", () => {
    expect(requirementNewHref).toBe("/requirements/new");
    expect(requirementEditHref("r-1")).toBe("/requirements/r-1/edit");
    expect(requirementEditHref("r/1")).toBe("/requirements/r%2F1/edit");
    expect(requirementListHref()).toBe("/requirements");
    expect(requirementListHref("r-1")).toBe("/requirements?open=r-1");
    expect(requirementListHref("")).toBe("/requirements");
  });
});

describe("rupeesText", () => {
  it("formats typed rupees, keeps empty as null and leaves text that is not an amount as typed", () => {
    expect(rupeesText("25000")).toBe("₹25,000");
    expect(rupeesText(" 25000.50 ")).toBe("₹25,000.50");
    expect(rupeesText("0")).toBe("₹0");
    expect(rupeesText("")).toBeNull();
    expect(rupeesText("  ")).toBeNull();
    expect(rupeesText("abc")).toBe("abc");
    expect(rupeesText("-5")).toBe("-5");
  });
});

describe("typedRange", () => {
  const id = (n: string) => n;
  it("reads both ends, one end or neither", () => {
    expect(typedRange("2", "5", id)).toBe("2 to 5");
    expect(typedRange("3", "3", id)).toBe("3");
    expect(typedRange("2", "", id)).toBe("From 2");
    expect(typedRange(" ", "5", id)).toBe("Up to 5");
    expect(typedRange("", "", id)).toBeNull();
  });
});

describe("descriptionPreview", () => {
  it("is null for an empty description and folds spaces", () => {
    expect(descriptionPreview("   ")).toBeNull();
    expect(descriptionPreview(" Night\n\n shift  ")).toBe("Night shift");
  });

  it("keeps 160 characters whole and cuts a longer one to 159 plus an ellipsis", () => {
    expect(descriptionPreview("a".repeat(160))).toBe("a".repeat(160));
    const long = descriptionPreview("b".repeat(161));
    expect(long).toBe(`${"b".repeat(159)}…`);
    expect(long).toHaveLength(160);
  });
});

describe("autoReopenOf", () => {
  it("keeps a saved choice and starts at Yes when none is saved", () => {
    expect(autoReopenOf(true)).toBe(true);
    expect(autoReopenOf(false)).toBe(false);
    expect(autoReopenOf(null)).toBe(true);
    expect(autoReopenOf(undefined)).toBe(true);
  });
});

describe("requirementReviewSections", () => {
  it("gives one card per field step, each editing its own step", () => {
    expect(requirementReviewSections(reviewInput()).map((s) => [s.key, s.title, s.step])).toEqual([
      ["role", "Client & role", 0],
      ["profile", "Candidate profile", 1],
      ["commercials", "Commercials & sharing", 2],
    ]);
  });

  it("reads the role step, with no reason row when nothing is requested", () => {
    const role = rowsOf(reviewInput({ location: "Pune" }), 0);
    expect(role.Client).toBe("Deepa Mills");
    expect(role["Job title"]).toBe("Customer support executive");
    expect(role.Openings).toBe("3");
    expect(role.Location).toBe("Pune");
    expect(role.Status).toBe("Open");
    expect(role.Priority).toBe("Medium");
    expect(role["Open it again if a joiner leaves"]).toBe("Yes");
    expect("Reason" in role).toBe(false);
  });

  it("reads the reopen choice once a filled rule is set", () => {
    expect(rowsOf(reviewInput({}, { filledRule: "CLOSE", autoReopen: false }), 0)["Open it again if a joiner leaves"]).toBe("No");
    expect(rowsOf(reviewInput({}, { filledRule: "CLOSE", autoReopen: true }), 0)["Open it again if a joiner leaves"]).toBe("Yes");
  });

  it("reads the reopen choice step 1 shows (disabled) while the filled rule is off, never Not stated (T-2415)", () => {
    expect(rowsOf(reviewInput({}, { filledRule: "OFF", autoReopen: true }), 0)["Open it again if a joiner leaves"]).toBe("Yes");
    expect(rowsOf(reviewInput({}, { filledRule: "OFF", autoReopen: false }), 0)["Open it again if a joiner leaves"]).toBe("No");
  });

  it("reads the same reopen choice under every filled rule", () => {
    for (const filledRule of REQUIREMENT_FILLED_RULES) {
      for (const autoReopen of [true, false]) {
        expect(rowsOf(reviewInput({}, { filledRule, autoReopen }), 0)["Open it again if a joiner leaves"]).toBe(autoReopen ? "Yes" : "No");
      }
    }
  });

  it("reads Yes for a requirement with no saved reopen choice, as step 1 starts it", () => {
    for (const saved of [undefined, null]) {
      expect(rowsOf(reviewInput({}, { filledRule: "OFF", autoReopen: autoReopenOf(saved) }), 0)["Open it again if a joiner leaves"]).toBe("Yes");
    }
  });

  it("shows a Manager's hold request as the current status asking for the new one, with the reason", () => {
    const role = rowsOf(reviewInput({}, { editing: { status: "OPEN" }, status: "ON_HOLD", requesting: true, reason: " Client paused " }), 0);
    expect(role.Status).toBe("Open (asking the Owner for on hold)");
    expect(role.Reason).toBe("Client paused");
  });

  it("leaves an empty reason empty and a missing client name empty", () => {
    const role = rowsOf(reviewInput({}, { editing: { status: "OPEN" }, status: "CLOSED", requesting: true, reason: "  ", clientName: null }), 0);
    expect(role.Reason).toBeNull();
    expect(role.Client).toBeNull();
  });

  it("reads the profile in words: years, rupees, labels and the short description", () => {
    const profile = rowsOf(
      reviewInput(
        { experienceMinYears: "1", experienceMaxYears: "1", salaryMin: "15000", salaryMax: "25000", qualification: "Graduate", ageMin: "21", ageMax: "" },
        { description: "Inbound calls", gender: "FEMALE", salaryBasis: "ANNUAL_CTC" },
      ),
      1,
    );
    expect(profile.Experience).toBe("1 year");
    expect(profile.Salary).toBe("₹15,000 to ₹25,000");
    expect(profile.Qualification).toBe("Graduate");
    expect(profile.Industry).toBeNull();
    expect(profile.Age).toBe("From 21");
    expect(profile["Job description"]).toBe("Inbound calls");
    expect(profile.Gender).not.toBe("FEMALE");
    expect(profile["Salary basis"]).not.toBe("ANNUAL_CTC");
  });

  it("reads plural years and an empty profile", () => {
    expect(rowsOf(reviewInput({ experienceMinYears: "2", experienceMaxYears: "5" }), 1).Experience).toBe("2 to 5 years");
    const empty = rowsOf(reviewInput(), 1);
    expect(empty.Experience).toBeNull();
    expect(empty.Salary).toBeNull();
    expect(empty.Age).toBeNull();
    expect(empty["Job description"]).toBeNull();
  });

  it("shows the JD file only when adding", () => {
    expect(rowsOf(reviewInput({}, { jdFileName: "jd.pdf" }), 1)["JD file"]).toBe("jd.pdf");
    expect(rowsOf(reviewInput(), 1)["JD file"]).toBeNull();
    expect("JD file" in rowsOf(reviewInput({}, { editing: { status: "OPEN" } }), 1)).toBe(false);
  });

  it("reads the commercials for a fee role: the client's fee and basis when empty", () => {
    const terms = rowsOf(reviewInput(), 2);
    expect(terms.Fee).toBe("The client's fee");
    expect(terms["Fee (% of CTC)"]).toBeNull();
    expect(terms["Fee basis"]).toBe("Same as client");
    expect(terms["Payment terms"]).toBeNull();
    expect(terms["Salary slabs"]).toBeNull();
    expect(terms["Confidential client"]).toBe("Yes, the name is hidden");
    expect(terms["Publish on website"]).toBe("No");
  });

  it("reads typed commercials, counting only filled slabs", () => {
    const terms = rowsOf(
      reviewInput(
        { fee: "50000", feePercent: "8.33", replacementDays: "90", paymentTermsDays: "30" },
        {
          feeCtcBasis: "ANNUAL_CTC",
          confidential: false,
          publish: true,
          slabRows: [
            { upTo: "500000", kind: "FLAT", value: "25000" },
            { upTo: "", kind: "PERCENT", value: " " },
          ],
        },
      ),
      2,
    );
    expect(terms.Fee).toBe("₹50,000");
    expect(terms["Fee (% of CTC)"]).toBe("8.33%");
    expect(terms["Replacement days"]).toBe("90");
    expect(terms["Fee basis"]).not.toBe("Same as client");
    expect(terms["Payment terms"]).toBe("30 days");
    expect(terms["Salary slabs"]).toBe("1 slab");
    expect(terms["Confidential client"]).toBe("No, the name is shown");
    expect(terms["Publish on website"]).toBe("Yes");
  });

  it("reads who the job is sent to, adding only (T-2454)", () => {
    const sent = rowsOf(reviewInput({}, { sentPeople: ["Deepa One", "Deepa Two"], sentVendors: ["Deepa Staffing"] }), 2);
    expect(sent["Send to people"]).toBe("Deepa One, Deepa Two");
    expect(sent["Send to vendors"]).toBe("Deepa Staffing");
    const none = rowsOf(reviewInput(), 2);
    expect(none["Send to people"]).toBeNull();
    expect(none["Send to vendors"]).toBeNull();
    const editing = rowsOf(reviewInput({}, { editing: { status: "OPEN" }, sentPeople: ["Deepa One"] }), 2);
    expect("Send to people" in editing).toBe(false);
    expect("Send to vendors" in editing).toBe(false);
  });

  it("says slabs in the plural", () => {
    const rows = [
      { upTo: "500000", kind: "FLAT" as const, value: "25000" },
      { upTo: "", kind: "PERCENT" as const, value: "8" },
    ];
    expect(rowsOf(reviewInput({}, { slabRows: rows }), 2)["Salary slabs"]).toBe("2 slabs");
  });

  it("hides the fee terms from a role without fees and Publish from a role that cannot publish", () => {
    const terms = rowsOf(reviewInput({}, { withCommercials: false, canPublish: false }), 2);
    // The two "Send to" rows follow while adding (T-2454).
    expect(Object.keys(terms)).toEqual(["Fee", "Confidential client", "Send to people", "Send to vendors"]);
  });
});

describe("reviewMissing", () => {
  it("is empty when nothing is wrong", () => {
    expect(reviewMissing({})).toEqual([]);
  });

  it("names each problem with its step, in step order", () => {
    expect(reviewMissing({ feePaise: "Enter the fee.", title: "Enter the job title.", ageMin: "Too young." })).toEqual([
      "Client & role: Enter the job title.",
      "Candidate profile: Too young.",
      "Commercials & sharing: Enter the fee.",
    ]);
  });

  it("leaves out a key no step shows", () => {
    expect(reviewMissing({ somethingElse: "?" })).toEqual([]);
  });
});

describe("requirementStepValue", () => {
  it("shows the title, the experience and the client-name choice", () => {
    const i = input({ title: " Deepa role ", experienceMinYears: "2" });
    expect(requirementStepValue(0, i)).toBe("Deepa role");
    expect(requirementStepValue(1, i)).toBe("From 2 years");
    expect(requirementStepValue(2, i)).toBe("Confidential client");
    expect(requirementStepValue(2, { ...i, confidential: false })).toBe("Client name shown");
    expect(requirementStepValue(3, i)).toBeNull();
  });

  it("is empty for an empty title or no experience", () => {
    const i = input({ title: "" });
    expect(requirementStepValue(0, i)).toBeNull();
    expect(requirementStepValue(1, i)).toBeNull();
  });
});

describe("changedRequirementFields (T-2507)", () => {
  const slabs = [
    { upToCtcPaise: 30000000, flatPaise: 2500000, basisPoints: null },
    { upToCtcPaise: null, flatPaise: null, basisPoints: 833 },
  ];
  const fields = fieldsOf(input({}, { publish: true, description: "Calls" }));
  const saved = { ...fields, description: "Calls ", publishedOnWebsite: true, autoReopen: null, feeSlabs: [] } as unknown as Requirement;

  it("is empty when nothing was edited, reading an unset reopen choice, padded text and no slabs as the form does", () => {
    expect(changedRequirementFields(fields, saved)).toEqual({});
    expect(changedRequirementFields({ ...fields, feeSlabs: slabs }, { ...saved, feeSlabs: slabs })).toEqual({});
  });

  it("carries each edited field, a cleared one as null", () => {
    expect(changedRequirementFields({ ...fields, status: "CLOSED", publishOnWebsite: false, description: null, feeSlabs: slabs }, saved)).toEqual({
      status: "CLOSED",
      publishOnWebsite: false,
      description: null,
      feeSlabs: slabs,
    });
  });
});

describe("custom fields of a job (T-2426, D-22407)", () => {
  const def = (id: string, type: string, options: string[] = []) => ({ id, label: `Field ${id}`, type, options, hint: null }) as RequirementFormInput["customFields"][number];
  const defs = [def("t", "TEXT"), def("n", "NUMBER"), def("b", "BOOLEAN"), def("d", "DATE"), def("s", "SELECT", ["Remote"]), def("m", "MULTISELECT", ["A", "B"])];
  const texts = { t: " Ten ", n: "0", b: "no", d: "2026-12-31", s: "Remote", m: ["A", "B"] };
  const empty = { t: "", n: "", b: "", d: "", s: "", m: [] };
  const editing = { status: "OPEN" } as const;
  const saved = (customFields: Record<string, unknown>) => ({ status: "OPEN", customFields }) as unknown as Requirement;
  const rowsOf = (over: Partial<RequirementFormInput>) =>
    requirementReviewSections({ ...input({}, over), clientName: null, jdFileName: null }).find((s) => s.key === "profile")?.rows.filter((r) => r.label.startsWith("Field "));

  it("sit on the Candidate profile step, by the name the API's sentences use", () => {
    expect(stepOfField("customFields.t")).toBe(1);
    expect(firstStepOf(["customFields.t", "feePaise"])).toBe(1);
  });

  it("adding sends every filled value in its own type and leaves the empty ones out", () => {
    expect(fieldsOf(input({}, { customFields: defs, customTexts: texts })).customFields).toEqual({ t: "Ten", n: 0, b: false, d: "2026-12-31", s: "Remote", m: ["A", "B"] });
    expect(fieldsOf(input({}, { customFields: defs, customTexts: { ...empty, t: "x" } })).customFields).toEqual({ t: "x" });
  });

  it("names each required field left empty, so the save stops on its step (T-2425a)", () => {
    const required = [{ ...def("t", "TEXT"), required: true }];
    expect(problemsOf(input({}, { customFields: required, customTexts: { t: " " } }))).toEqual({ "customFields.t": "Fill in Field t." });
    expect(problemsOf(input({}, { editing: saved({}), customFields: required, customTexts: { t: "" } }))).toHaveProperty("customFields.t");
    expect(fieldsOf(input({}, { customFields: required, customTexts: { t: "x" } })).customFields).toEqual({ t: "x" });
  });

  it("sends an empty map when none is filled, so the API checks the required ones, and none when the agency has no field", () => {
    expect(fieldsOf(input({}, { customFields: defs, customTexts: empty })).customFields).toEqual({});
    expect(fieldsOf(input())).not.toHaveProperty("customFields");
  });

  it("a number that is not one is a problem of its field on step 2, and nothing is sent", () => {
    const problems = problemsOf(input({}, { customFields: defs, customTexts: { ...texts, n: "many" } }));
    expect(problems).toEqual({ "customFields.n": "Enter a number for Field n." });
    expect(stepProblems(1, problems)).toEqual(problems);
    expect(stepProblems(0, problems)).toEqual({});
    expect(customProblems({ ...problems, title: "Enter the job title." })).toEqual({ n: "Enter a number for Field n." });
    expect(reviewMissing(problems)).toEqual(["Candidate profile: Enter a number for Field n."]);
  });

  it("an edit sends only the values that changed, null for an emptied one", () => {
    const fields = fieldsOf(input({}, { editing, customFields: defs, customTexts: { ...texts, t: "", n: "7" } }));
    const body = changedRequirementFields(fields, saved({ t: "Ten", n: 0, b: false, d: "2026-12-31", s: "Remote", m: ["A", "B"] }));
    expect(body.customFields).toEqual({ t: null, n: 7 });
  });

  it("an edit that touches no custom value sends none, even one whose option was removed since", () => {
    const fields = fieldsOf(input({}, { editing, customFields: defs, customTexts: { ...empty, s: "Office" } }));
    expect(changedRequirementFields(fields, saved({ s: "Office" })).customFields).toEqual({});
    expect(changedRequirementFields(fieldsOf(input({}, { editing })), saved({ gone: "kept" }))).not.toHaveProperty("customFields");
  });

  it("an edit of a job with no stored values sends the filled one", () => {
    const fields = fieldsOf(input({}, { editing, customFields: defs, customTexts: { ...empty, b: "yes" } }));
    expect(changedRequirementFields(fields, { status: "OPEN" } as unknown as Requirement).customFields).toEqual({ b: true });
  });

  it("the review shows a row per field in words, empty ones as not stated and a wrong number as typed", () => {
    expect(rowsOf({ customFields: defs, customTexts: texts })?.map((r) => r.value)).toEqual(["Ten", "0", "No", "31 Dec 2026", "Remote", "A, B"]);
    expect(rowsOf({ customFields: defs, customTexts: empty })?.every((r) => r.value === null)).toBe(true);
    expect(rowsOf({ customFields: defs, customTexts: { ...empty, n: "many" } })?.[1]?.value).toBe("many");
    expect(rowsOf({})).toEqual([]);
  });
});
