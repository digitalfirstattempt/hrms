import { describe, expect, it } from "vitest";
import {
  confidentialOf,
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
  type RequirementFormInput,
} from "./requirement-wizard";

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
    for (const name of ["feePaise", "feePercentBp", "feeSlabs", "showClientName", "publishOnWebsite", "paymentTermsDays"]) expect(stepOfField(name)).toBe(2);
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
      expect(requirementHints(role)).toEqual(['A confidential client shows as "Confidential client" to vendors and on the website.']);
    }
  });
});
