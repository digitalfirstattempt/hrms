import { EMAIL_MESSAGE, missingVendorGateFields, PHONE_MESSAGE, VENDOR_SUBMISSION_GATE_FIELDS } from "@fa/shared";
import { describe, expect, it } from "vitest";
import { rupeeInputToPaise } from "@/lib/money";
import { RESUME_MAX_BYTES } from "@/lib/resume-file";
import { experienceToMonths } from "./format";
import {
  BLANK_SUBMIT_INPUT,
  continueFrom,
  firstFailingStep,
  firstStepWithFieldError,
  GATE_FIELD_ERROR,
  isDirty,
  LAST_SUBMIT_STEP,
  NO_JOB_TEXT,
  REQUIRED_SUBMIT_FIELDS,
  reviewMissing,
  reviewSections,
  stepDone,
  stepOfField,
  stepValue,
  submitBody,
  SUBMIT_WIZARD_STEPS,
  validateStep,
  type SubmitContext,
  type SubmitInput,
} from "./submit-wizard";

const file = (name = "deepa.pdf", size = 1000) => ({ name, size }) as File;
const good: SubmitInput = {
  name: " Deepa ",
  phone: " 98765 43210 ",
  email: " deepa@example.com ",
  location: " Pune ",
  years: "2",
  months: "6",
  currentCtc: "2,40,000",
  expectedCtc: "300000.50",
  notice: "30",
  education: " B.Com ",
  sector: " Retail ",
  currentCompany: " Deepa Stores ",
  consent: true,
};
const ready: SubmitContext = { resume: file(), questionProblem: null, clientProblem: null, customProblem: null, askedProblem: null };
const none: SubmitContext = { resume: null, questionProblem: null, clientProblem: null, customProblem: null, askedProblem: null };

/**
 * The body the one-page form (T-701, removed in T-2375) built from its `FormData`, copied from it line for line: the
 * wizard must send the same keys and values for the same typed text.
 */
function flatFormBody(typed: SubmitInput) {
  const text = (value: string) => value.trim();
  return {
    name: text(typed.name),
    phone: text(typed.phone),
    email: text(typed.email) || null,
    currentLocation: text(typed.location),
    experienceMonths: experienceToMonths(text(typed.years), text(typed.months)),
    currentCtcPaise: rupeeInputToPaise(text(typed.currentCtc)),
    expectedCtcPaise: rupeeInputToPaise(text(typed.expectedCtc)),
    noticePeriodDays: Number(typed.notice),
    // The optional profile added after it (T-2502).
    education: text(typed.education) || null,
    sector: text(typed.sector) || null,
    currentCompany: text(typed.currentCompany) || null,
    consent: true,
  };
}

describe("SUBMIT_WIZARD_STEPS", () => {
  it("is the four steps of the spec, review last", () => {
    expect(SUBMIT_WIZARD_STEPS.map((step) => step.label)).toEqual(["Select job", "Candidate details", "Upload resume", "Review & submit"]);
    expect(LAST_SUBMIT_STEP).toBe(3);
    expect(SUBMIT_WIZARD_STEPS.every((step) => step.subtitle.length > 0)).toBe(true);
  });
});

describe("validateStep: Select job", () => {
  it("passes with no job (the job is optional) and with a job whose questions are answered", () => {
    expect(validateStep(0, BLANK_SUBMIT_INPUT, none)).toEqual({});
  });

  it("holds back a mandatory question left blank, with its sentence", () => {
    expect(validateStep(0, BLANK_SUBMIT_INPUT, { resume: null, questionProblem: "Answer “Has a bike?”.", clientProblem: null, customProblem: null, askedProblem: null })).toEqual({ questions: "Answer “Has a bike?”." });
  });

  it("holds back the client's own question left blank or wrong, beside the job's (T-2457a)", () => {
    const context = { resume: null, questionProblem: "Answer “Has a bike?”.", clientProblem: 'Answer "Shift".', customProblem: null, askedProblem: null };
    expect(validateStep(0, BLANK_SUBMIT_INPUT, context)).toEqual({ questions: "Answer “Has a bike?”.", clientFields: 'Answer "Shift".' });
    expect(continueFrom(1, good, { ...none, clientProblem: 'Answer "Shift".' })).toEqual({ step: 0, errors: { clientFields: 'Answer "Shift".' } });
    expect(reviewMissing(good, { ...ready, clientProblem: 'Answer "Shift".' })).toEqual(['Select job: Answer "Shift".']);
    // Only on Select job.
    expect(validateStep(1, good, context)).toEqual({});
  });

  it("asks for the agency's required fields on Select job and names them on the review (T-2507)", () => {
    const customProblem = "Fill in Grade.";
    expect(continueFrom(1, good, { ...none, customProblem })).toEqual({ step: 0, errors: { customFields: customProblem } });
    expect(reviewMissing(good, { ...ready, customProblem })).toEqual([`Select job: ${customProblem}`]);
  });

  it("checks nothing of the candidate or the resume", () => {
    expect(validateStep(0, BLANK_SUBMIT_INPUT, none)).toEqual({});
  });
});

describe("validateStep: Candidate details", () => {
  it("passes a complete candidate", () => {
    expect(validateStep(1, good, none)).toEqual({});
  });

  it("names every empty required field with the one-page form's sentences", () => {
    expect(validateStep(1, BLANK_SUBMIT_INPUT, none)).toEqual({
      name: "Enter the full name.",
      phone: "Enter the mobile number.",
      location: "Enter the current location.",
      experience: "Enter the total experience (0 for a fresher).",
      currentCtc: "Enter the current CTC in rupees a year.",
      expectedCtc: "Enter the expected CTC in rupees a year.",
      notice: "Choose the notice period.",
    });
  });

  it("treats spaces as empty", () => {
    const errors = validateStep(1, { ...good, name: "   ", phone: " ", location: "\t" }, none);
    expect(Object.keys(errors).sort()).toEqual(["location", "name", "phone"]);
  });

  it.each([
    ["0", "", undefined],
    ["", "0", undefined],
    ["50", "0", undefined],
    ["50", "1", "Enter whole years and months, up to 50 years."],
    ["2.5", "", "Enter whole years and months, up to 50 years."],
    ["two", "", "Enter whole years and months, up to 50 years."],
    ["", "", "Enter the total experience (0 for a fresher)."],
  ])("experience %j years %j months", (years, months, message) => {
    expect(validateStep(1, { ...good, years, months }, none).experience).toBe(message);
  });

  it.each([
    ["0", undefined],
    ["240000", undefined],
    ["2,40,000.50", undefined],
    ["", "Enter the current CTC in rupees a year."],
    ["abc", "Enter the amount in rupees, like 240000."],
    ["1.234", "Enter the amount in rupees, like 240000."],
  ])("current CTC %j", (currentCtc, message) => {
    expect(validateStep(1, { ...good, currentCtc }, none).currentCtc).toBe(message);
  });

  // T-2396: the put-forward gate needs it and a vendor cannot edit a saved candidate, so the wizard asks for it.
  it.each([
    ["0", undefined],
    ["300000", undefined],
    ["3,00,000.50", undefined],
    ["", "Enter the expected CTC in rupees a year."],
    ["   ", "Enter the expected CTC in rupees a year."],
    ["lots", "Enter the amount in rupees, like 300000."],
    ["1.234", "Enter the amount in rupees, like 300000."],
  ])("expected CTC %j", (expectedCtc, message) => {
    expect(validateStep(1, { ...good, expectedCtc }, none).expectedCtc).toBe(message);
  });

  it("takes notice 0 (can join at once) as chosen", () => {
    expect(validateStep(1, { ...good, notice: "0" }, none).notice).toBeUndefined();
  });

  it.each([
    ["98765", "deepa@example.com", { phone: PHONE_MESSAGE }],
    ["022 2345 6789", " ", { phone: PHONE_MESSAGE }],
    ["+91 98765 43210", "deepa@example", { email: EMAIL_MESSAGE }],
    ["123", "x", { phone: PHONE_MESSAGE, email: EMAIL_MESSAGE }],
    ["09876543210", "deepa@example.com", {}],
  ])("checks mobile %j and email %j with the shared rules (T-2441b)", (phone, email, errors) => {
    expect(validateStep(1, { ...good, phone, email }, none)).toEqual(errors);
    expect(submitBody({ ...good, phone, email }) === null).toBe(Object.keys(errors).length > 0);
  });

  it("does not ask for the email or the consent here", () => {
    expect(validateStep(1, { ...good, email: "", consent: false }, none)).toEqual({});
  });
});

describe("validateStep: Upload resume", () => {
  it("passes a resume with the consent ticked", () => {
    expect(validateStep(2, good, ready)).toEqual({});
  });

  it("asks for the resume and the consent", () => {
    expect(validateStep(2, BLANK_SUBMIT_INPUT, none)).toEqual({
      resume: "Choose the resume.",
      consent: "Confirm that the candidate agreed to be represented by your agency.",
    });
  });

  it.each([
    [file("cv.txt"), "The resume must be a PDF, DOC or DOCX file."],
    [file("cv.pdf", 0), "The resume file is empty."],
    [file("cv.docx", RESUME_MAX_BYTES + 1), "The resume must be 2 MB or smaller."],
  ])("refuses a file the API would refuse", (resume, message) => {
    expect(validateStep(2, good, { resume, questionProblem: null, clientProblem: null, customProblem: null, askedProblem: null })).toEqual({ resume: message });
  });

  it("takes a file of exactly 2 MB", () => {
    expect(validateStep(2, good, { resume: file("cv.DOC", RESUME_MAX_BYTES), questionProblem: null, clientProblem: null, customProblem: null, askedProblem: null })).toEqual({});
  });
});

describe("validateStep: Review", () => {
  it("has no checks of its own", () => {
    expect(validateStep(3, BLANK_SUBMIT_INPUT, none)).toEqual({});
  });
});

describe("firstFailingStep and reviewMissing", () => {
  it("is null and empty when every step passes", () => {
    expect(firstFailingStep(good, ready)).toBeNull();
    expect(reviewMissing(good, ready)).toEqual([]);
  });

  it("finds the first step with a problem, in step order", () => {
    expect(firstFailingStep(BLANK_SUBMIT_INPUT, { resume: null, questionProblem: "Answer “Q”.", clientProblem: null, customProblem: null, askedProblem: null })).toEqual({ step: 0, errors: { questions: "Answer “Q”." } });
    expect(firstFailingStep(BLANK_SUBMIT_INPUT, none)?.step).toBe(1);
    expect(firstFailingStep(good, none)).toEqual({ step: 2, errors: { resume: "Choose the resume." } });
  });

  it("lists every problem by its step", () => {
    expect(reviewMissing({ ...good, name: "", consent: false }, none)).toEqual([
      "Candidate details: Enter the full name.",
      "Upload resume: Choose the resume.",
      "Upload resume: Confirm that the candidate agreed to be represented by your agency.",
    ]);
  });
});

describe("the put-forward gate and the wizard ask for the same fields (T-2396)", () => {
  /** Every problem of a blank form, over the steps before the review. */
  const blankErrors = () => SUBMIT_WIZARD_STEPS.slice(0, LAST_SUBMIT_STEP).flatMap((_step, index) => Object.keys(validateStep(index, BLANK_SUBMIT_INPUT, none)));

  it.each(VENDOR_SUBMISSION_GATE_FIELDS)("the wizard holds a blank %s back before the review", (field) => {
    expect(blankErrors()).toContain(GATE_FIELD_ERROR[field]);
  });

  it("maps every gate field, and no other, to one of its own checks", () => {
    expect(Object.keys(GATE_FIELD_ERROR).sort()).toEqual([...VENDOR_SUBMISSION_GATE_FIELDS].sort());
    expect(new Set(Object.values(GATE_FIELD_ERROR)).size).toBe(VENDOR_SUBMISSION_GATE_FIELDS.length);
  });

  it("builds a body that passes the gate once the resume is there: no gate field is ever sent null", () => {
    /** What the gate would still refuse of the candidate this input saves, with its resume stored. */
    const gaps = (typed: SubmitInput) => {
      const body = submitBody(typed);
      if (!body) throw new Error("The input did not pass the wizard's own checks.");
      // A key the body leaves out is saved as null.
      return missingVendorGateFields({ ...body, expectedCtcPaise: body.expectedCtcPaise ?? null, resume: "stored" });
    };
    expect(gaps(good)).toEqual([]);
    // The least a vendor can type: a fresher on no pay who can join at once.
    expect(gaps({ ...good, years: "0", months: "", currentCtc: "0", expectedCtc: "0", notice: "0" })).toEqual([]);
  });

  it("marks every gate field of a step as required on that step", () => {
    for (const field of VENDOR_SUBMISSION_GATE_FIELDS) expect(REQUIRED_SUBMIT_FIELDS).toContain(GATE_FIELD_ERROR[field]);
  });
});

describe("continueFrom and stepDone (T-2396): a job chosen by a link skips no check", () => {
  const unanswered: SubmitContext = { resume: null, questionProblem: "Answer “Has a bike?”.", clientProblem: null, customProblem: null, askedProblem: null };

  it("goes on to the next step when this step and the ones before it pass", () => {
    expect(continueFrom(0, BLANK_SUBMIT_INPUT, none)).toEqual({ step: 1, errors: {} });
    expect(continueFrom(1, good, none)).toEqual({ step: 2, errors: {} });
    expect(continueFrom(2, good, ready)).toEqual({ step: 3, errors: {} });
  });

  it("stays on the step with its problems", () => {
    expect(continueFrom(1, BLANK_SUBMIT_INPUT, none).step).toBe(1);
    expect(continueFrom(2, good, none)).toEqual({ step: 2, errors: { resume: "Choose the resume." } });
  });

  it("opens Select job from the candidate step when the linked job has a mandatory question left blank", () => {
    expect(continueFrom(1, good, unanswered)).toEqual({ step: 0, errors: { questions: "Answer “Has a bike?”." } });
    expect(continueFrom(2, good, { ...unanswered, resume: file() })).toEqual({ step: 0, errors: { questions: "Answer “Has a bike?”." } });
  });

  it("reports the earlier step before this one's own problems", () => {
    expect(continueFrom(1, BLANK_SUBMIT_INPUT, unanswered).step).toBe(0);
  });

  it("shows a passed step as done only while it still passes", () => {
    expect(stepDone(0, 1, good, none)).toBe(true);
    expect(stepDone(0, 1, good, unanswered)).toBe(false);
    expect(stepDone(1, 2, BLANK_SUBMIT_INPUT, none)).toBe(false);
    expect(stepDone(1, 2, good, none)).toBe(true);
    // Not passed yet: the current step and the ones after it.
    expect(stepDone(1, 1, good, none)).toBe(false);
    expect(stepDone(2, 1, good, ready)).toBe(false);
  });
});

describe("submitBody", () => {
  it("builds the API's body: trimmed text, months, paise and the notice as a number", () => {
    expect(submitBody(good)).toEqual({
      name: "Deepa",
      phone: "98765 43210",
      email: "deepa@example.com",
      currentLocation: "Pune",
      experienceMonths: 30,
      currentCtcPaise: 24_000_000,
      expectedCtcPaise: 30_000_050,
      noticePeriodDays: 30,
      education: "B.Com",
      sector: "Retail",
      currentCompany: "Deepa Stores",
      consent: true,
    });
  });

  it.each([
    ["all fields", good],
    ["no profile", { ...good, education: "", sector: " ", currentCompany: "" }],
    ["no email", { ...good, email: "" }],
    ["a fresher who can join at once", { ...good, years: "0", months: "", currentCtc: "0", expectedCtc: "0", notice: "0" }],
    ["months only and paise", { ...good, years: "", months: "11", currentCtc: "₹ 1,200.5", expectedCtc: "0.01" }],
    ["the largest experience", { ...good, years: "50", months: "0" }],
  ] as const)("sends exactly what the one-page form sent, plus the optional profile (T-2502): %s", (_name, typed) => {
    const body = submitBody(typed);
    expect(body).toEqual(flatFormBody(typed));
    expect(Object.keys(body ?? {}).sort()).toEqual(
      ["consent", "currentCtcPaise", "currentLocation", "email", "expectedCtcPaise", "experienceMonths", "name", "noticePeriodDays", "phone", "education", "sector", "currentCompany"].sort(),
    );
  });

  it("never carries a vendor, owner, stage or job", () => {
    const body = submitBody(good) ?? {};
    for (const key of ["vendorId", "ownerId", "stage", "requirementId", "status"]) expect(body).not.toHaveProperty(key);
  });

  it("sends null, not an empty text, for an empty email, and zero as zero for the expected CTC", () => {
    expect(submitBody({ ...good, email: "  ", expectedCtc: "0" })).toMatchObject({ email: null, expectedCtcPaise: 0 });
  });

  it.each([
    ["an empty name", { name: "" }],
    ["no experience", { years: "", months: "" }],
    ["a bad CTC", { currentCtc: "x" }],
    ["a bad expected CTC", { expectedCtc: "x" }],
    ["no expected CTC (T-2396)", { expectedCtc: " " }],
    ["no notice", { notice: "" }],
    ["no consent", { consent: false }],
  ])("is null with %s", (_name, patch) => {
    expect(submitBody({ ...good, ...patch })).toBeNull();
  });
});

describe("stepOfField and firstStepWithFieldError", () => {
  it.each([
    ["requirementId", 0],
    ["name", 1],
    ["phone", 1],
    ["email", 1],
    ["currentLocation", 1],
    ["experienceMonths", 1],
    ["noticePeriodDays", 1],
    ["currentCtcPaise", 1],
    ["expectedCtcPaise", 1],
    ["consent", 2],
    ["answers.0.answer", null],
    ["unknown", null],
  ])("%s is on step %s", (name, step) => {
    expect(stepOfField(name)).toBe(step);
  });

  it("opens the earliest step the API refused a field on", () => {
    expect(firstStepWithFieldError({ consent: ["x"], phone: ["y"] })).toBe(1);
    expect(firstStepWithFieldError({ consent: ["x"] })).toBe(2);
    expect(firstStepWithFieldError({})).toBeNull();
    expect(firstStepWithFieldError({ other: ["x"] })).toBeNull();
  });
});

describe("stepValue", () => {
  const choices = { jobLabel: "Cook · Pune", resumeName: "deepa.pdf" };
  it("shows the job, the candidate and the file under their done tabs", () => {
    expect(stepValue(0, good, choices)).toBe("Cook · Pune");
    expect(stepValue(1, good, choices)).toBe("Deepa");
    expect(stepValue(2, good, choices)).toBe("deepa.pdf");
    expect(stepValue(3, good, choices)).toBeNull();
  });

  it("says so when no job was chosen, and nothing for an empty name or no file", () => {
    const empty = { jobLabel: null, resumeName: null };
    expect(stepValue(0, BLANK_SUBMIT_INPUT, empty)).toBe(NO_JOB_TEXT);
    expect(stepValue(1, { ...good, name: "  " }, empty)).toBeNull();
    expect(stepValue(2, good, empty)).toBeNull();
  });
});

describe("reviewSections", () => {
  const rows = (index: number, sections = reviewSections(good, { jobLabel: "Cook · Pune", resumeName: "deepa.pdf" }, [{ label: "Has a bike?", value: " YES " }])) =>
    Object.fromEntries((sections[index]?.rows ?? []).map((row) => [row.label, row.value]));

  it("has one card per step before the review, each editing its own step", () => {
    const sections = reviewSections(good, { jobLabel: null, resumeName: null });
    expect(sections.map((s) => [s.key, s.step, s.title])).toEqual([
      ["job", 0, "Select job"],
      ["candidate", 1, "Candidate details"],
      ["resume", 2, "Upload resume"],
    ]);
  });

  it("reads the job and its answers back", () => {
    expect(rows(0)).toEqual({ Job: "Cook · Pune", "Has a bike?": "YES" });
    expect(reviewSections(good, { jobLabel: null, resumeName: null }, [{ label: "Has a bike?", value: " " }])[0]?.rows).toEqual([
      { label: "Job", value: NO_JOB_TEXT },
      { label: "Has a bike?", value: null },
    ]);
  });

  it("reads the candidate back in words, money as rupees", () => {
    expect(rows(1)).toEqual({
      "Full name": "Deepa",
      Mobile: "98765 43210",
      Email: "deepa@example.com",
      "Current location": "Pune",
      "Total experience": "2 yrs 6 mos",
      "Notice period": "30 days",
      "Current CTC (a year)": "₹2,40,000",
      "Expected CTC (a year)": "₹3,00,000.50",
      Qualification: "B.Com",
      Industry: "Retail",
      "Current company": "Deepa Stores",
    });
  });

  it("leaves empty values null (Not stated), a fresher as Fresher and a bad amount as typed", () => {
    const sections = reviewSections({ ...BLANK_SUBMIT_INPUT, years: "0", notice: "0", currentCtc: "abc" }, { jobLabel: null, resumeName: null });
    expect(rows(1, sections)).toEqual({
      "Full name": null,
      Mobile: null,
      Email: null,
      "Current location": null,
      "Total experience": "Fresher",
      "Notice period": "Can join at once",
      "Current CTC (a year)": "abc",
      "Expected CTC (a year)": null,
      Qualification: null,
      Industry: null,
      "Current company": null,
    });
    expect(rows(2, sections)).toEqual({ Resume: null, Consent: null });
  });

  it("reads the resume and the consent back", () => {
    expect(rows(2)).toEqual({ Resume: "deepa.pdf", Consent: "The candidate agreed to be represented by your agency" });
  });
});

describe("isDirty", () => {
  it("is clean for a blank form, even with a job chosen by a link", () => {
    expect(isDirty(BLANK_SUBMIT_INPUT, null, {})).toBe(false);
    expect(isDirty({ ...BLANK_SUBMIT_INPUT, name: "   " }, null, { q1: " " })).toBe(false);
  });

  it.each([
    ["typed text", { ...BLANK_SUBMIT_INPUT, phone: "9" }, null, {}],
    ["a chosen notice", { ...BLANK_SUBMIT_INPUT, notice: "0" }, null, {}],
    ["a ticked consent", { ...BLANK_SUBMIT_INPUT, consent: true }, null, {}],
    ["a chosen file", BLANK_SUBMIT_INPUT, file(), {}],
    ["an answer", BLANK_SUBMIT_INPUT, null, { q1: "YES" }],
  ] as const)("is dirty with %s", (_name, input, resume, answers) => {
    expect(isDirty(input, resume, answers)).toBe(true);
  });
});

describe("qualification, industry and current company (T-2502)", () => {
  const blank: SubmitInput = { ...good, education: " ", sector: "", currentCompany: "" };

  it("are optional: blanks hold nothing back and are sent as null", () => {
    expect(validateStep(1, blank, none)).toEqual({});
    expect(submitBody(blank)).toMatchObject({ education: null, sector: null, currentCompany: null });
  });

  it("are sent trimmed and read back on the review", () => {
    expect(submitBody(good)).toMatchObject({ education: "B.Com", sector: "Retail", currentCompany: "Deepa Stores" });
    const rows = (input: SubmitInput) => reviewSections(input, { jobLabel: null, resumeName: null })[1]?.rows.slice(-3);
    expect(rows(good)).toEqual([
      { label: "Qualification", value: "B.Com" },
      { label: "Industry", value: "Retail" },
      { label: "Current company", value: "Deepa Stores" },
    ]);
    expect(rows(blank)?.map((row) => row.value)).toEqual([null, null, null]);
  });

  it("a refusal of one opens the candidate step, and of a client answer Select job", () => {
    for (const field of ["education", "sector", "currentCompany"]) expect(stepOfField(field)).toBe(1);
    expect(stepOfField("clientFieldAnswers")).toBe(0);
  });
});

describe("the agency's own questions on the candidate step (T-2511)", () => {
  const askedProblem = "Enter a number for Deals.";

  it("a wrong answer holds the candidate step only, and is named on the review", () => {
    expect(validateStep(1, good, { ...none, askedProblem })).toEqual({ askedFields: askedProblem });
    expect(validateStep(0, good, { ...none, askedProblem })).toEqual({});
    expect(reviewMissing(good, { ...ready, askedProblem })).toEqual([`Candidate details: ${askedProblem}`]);
  });

  it("a server error on an answer opens the candidate step", () => {
    expect(stepOfField("customFields")).toBe(1);
  });

  it("the review reads them after the profile, a blank one as nothing", () => {
    const rows = reviewSections(good, { jobLabel: null, resumeName: null }, [], [{ label: "Product", value: "Home loans" }, { label: "City", value: " " }]).flatMap((s) => s.rows);
    const at = rows.findIndex((r) => r.label === "Current company");
    expect(rows.slice(at + 1, at + 3)).toEqual([{ label: "Product", value: "Home loans" }, { label: "City", value: null }]);
  });
});
