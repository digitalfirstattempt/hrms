import { describe, expect, it } from "vitest";
import {
  CLIENT_CUSTOM_FIELD_ANSWER_MAX,
  CLIENT_CUSTOM_FIELD_EDIT_ACTIONS,
  CLIENT_CUSTOM_FIELD_EDIT_ACTION_LABEL,
  CLIENT_CUSTOM_FIELD_TYPES,
  CLIENT_CUSTOM_FIELD_TYPE_LABEL,
  CLIENT_CUSTOM_FIELDS_MAX,
  clientFieldAnswer,
  clientFieldAnswerFits,
  clientFieldAnswerProblems,
  clientFieldInvalidSentence,
  clientFieldMissingSentence,
  clientFieldsRequiredForInterviewSentence,
  clientFormDetailList,
  clientFormGaps,
  missingClientFormDetails,
  moveNeedsClientForm,
  CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
  missingRequiredClientAnswers,
  type ClientCustomFieldRule,
} from "./client-custom-fields.js";
import { STAGES, type Stage } from "./stages.js";

const field = (over: Partial<ClientCustomFieldRule> = {}): ClientCustomFieldRule => ({
  id: "f1",
  label: "Shift preference",
  type: "TEXT",
  options: [],
  required: false,
  ...over,
});

describe("client custom field lists", () => {
  it("has the four types with a label each", () => {
    expect(CLIENT_CUSTOM_FIELD_TYPES).toEqual(["TEXT", "NUMBER", "DATE", "CHOICE"]);
    for (const t of CLIENT_CUSTOM_FIELD_TYPES) expect(CLIENT_CUSTOM_FIELD_TYPE_LABEL[t]).toBeTruthy();
  });

  it("has a label for each edit action", () => {
    for (const a of CLIENT_CUSTOM_FIELD_EDIT_ACTIONS) expect(CLIENT_CUSTOM_FIELD_EDIT_ACTION_LABEL[a]).toBeTruthy();
  });

  it("caps a client at 20 fields", () => {
    expect(CLIENT_CUSTOM_FIELDS_MAX).toBe(20);
  });
});

describe("clientFieldAnswer", () => {
  it("trims and treats blank, null, missing and non-strings as no answer", () => {
    expect(clientFieldAnswer({ f1: "  yes " }, "f1")).toBe("yes");
    expect(clientFieldAnswer({ f1: "   " }, "f1")).toBeNull();
    expect(clientFieldAnswer({ f1: "" }, "f1")).toBeNull();
    expect(clientFieldAnswer({ f1: null }, "f1")).toBeNull();
    expect(clientFieldAnswer({}, "f1")).toBeNull();
    expect(clientFieldAnswer({ f1: 5 as unknown as string }, "f1")).toBeNull();
  });
});

describe("clientFieldAnswerFits", () => {
  it("takes any text up to the limit", () => {
    expect(clientFieldAnswerFits(field(), "anything")).toBe(true);
    expect(clientFieldAnswerFits(field(), "a".repeat(CLIENT_CUSTOM_FIELD_ANSWER_MAX))).toBe(true);
    expect(clientFieldAnswerFits(field(), "a".repeat(CLIENT_CUSTOM_FIELD_ANSWER_MAX + 1))).toBe(false);
  });

  it("takes plain numbers only for NUMBER", () => {
    const n = field({ type: "NUMBER" });
    for (const ok of ["0", "12", "-3", "4.5"]) expect(clientFieldAnswerFits(n, ok)).toBe(true);
    for (const bad of ["abc", "1e3", "1,000", "4.", ".5", "Infinity"]) expect(clientFieldAnswerFits(n, bad)).toBe(false);
  });

  it("takes real YYYY-MM-DD days only for DATE", () => {
    const d = field({ type: "DATE" });
    expect(clientFieldAnswerFits(d, "2026-12-31")).toBe(true);
    expect(clientFieldAnswerFits(d, "2028-02-29")).toBe(true);
    expect(clientFieldAnswerFits(d, "2027-02-29")).toBe(false);
    expect(clientFieldAnswerFits(d, "2026-13-01")).toBe(false);
    expect(clientFieldAnswerFits(d, "31-12-2026")).toBe(false);
    expect(clientFieldAnswerFits(d, "2026-12-31T00:00:00Z")).toBe(false);
  });

  it("takes only a listed option for CHOICE, exact case", () => {
    const c = field({ type: "CHOICE", options: ["Day", "Night"] });
    expect(clientFieldAnswerFits(c, "Night")).toBe(true);
    expect(clientFieldAnswerFits(c, "night")).toBe(false);
    expect(clientFieldAnswerFits(c, "Evening")).toBe(false);
  });
});

describe("clientFieldAnswerProblems", () => {
  const fields = [
    field({ id: "a", required: true }),
    field({ id: "b", type: "NUMBER" }),
    field({ id: "c", type: "DATE", required: true }),
    field({ id: "d", type: "CHOICE", options: ["X"] }),
  ];

  it("is clean when every required field has a fitting answer and optional ones are left out", () => {
    expect(clientFieldAnswerProblems(fields, { a: "hi", c: "2026-01-01" })).toEqual({ missing: [], invalid: [] });
  });

  it("lists missing required fields in field order, blank counting as missing", () => {
    expect(clientFieldAnswerProblems(fields, { a: "  " })).toEqual({ missing: ["a", "c"], invalid: [] });
  });

  it("lists answers that do not fit, optional ones included", () => {
    expect(clientFieldAnswerProblems(fields, { a: "x", b: "ten", c: "soon", d: "Y" })).toEqual({
      missing: [],
      invalid: ["b", "c", "d"],
    });
  });

  it("ignores answers to unknown (archived or other) field ids", () => {
    expect(clientFieldAnswerProblems(fields, { a: "x", c: "2026-01-01", gone: "!!" })).toEqual({
      missing: [],
      invalid: [],
    });
  });

  it("is clean with no fields at all", () => {
    expect(clientFieldAnswerProblems([], {})).toEqual({ missing: [], invalid: [] });
  });
});

describe("sentences", () => {
  const fields = [
    field({ id: "t", label: "Notes" }),
    field({ id: "n", label: "Years", type: "NUMBER" }),
    field({ id: "d", label: "Free from", type: "DATE" }),
    field({ id: "c", label: "Shift", type: "CHOICE", options: ["Day"] }),
  ];

  it("names the first missing field", () => {
    expect(clientFieldMissingSentence(fields, ["n", "d"])).toBe(
      'This client needs "Years" before a candidate can be put forward. Fill it in.',
    );
    expect(clientFieldMissingSentence(fields, [])).toBeNull();
  });

  it("words the invalid sentence per type", () => {
    expect(clientFieldInvalidSentence(fields, ["n"])).toBe('Enter a number for "Years".');
    expect(clientFieldInvalidSentence(fields, ["d"])).toBe('Enter a date for "Free from".');
    expect(clientFieldInvalidSentence(fields, ["c"])).toBe('Choose one of the options for "Shift".');
    expect(clientFieldInvalidSentence(fields, ["t"])).toBe(`Keep "Notes" to ${CLIENT_CUSTOM_FIELD_ANSWER_MAX} characters.`);
    expect(clientFieldInvalidSentence(fields, [])).toBeNull();
  });
});

describe("missingRequiredClientAnswers (T-2479, D-22479)", () => {
  const stored = (fieldId: string, value: string) => ({ fieldId, value });

  it("lists required fields with no stored answer, in field order", () => {
    const fields = [field({ id: "b", required: true }), field({ id: "a", required: true })];
    expect(missingRequiredClientAnswers(fields, [])).toEqual(["b", "a"]);
  });

  it("counts a blank stored answer as missing", () => {
    expect(missingRequiredClientAnswers([field({ id: "a", required: true })], [stored("a", "   ")])).toEqual(["a"]);
  });

  it("is clean when every required field is answered", () => {
    const fields = [field({ id: "a", required: true }), field({ id: "b" })];
    expect(missingRequiredClientAnswers(fields, [stored("a", "Day")])).toEqual([]);
  });

  it("never counts optional fields", () => {
    expect(missingRequiredClientAnswers([field({ id: "a" }), field({ id: "b" })], [])).toEqual([]);
  });

  it("ignores archived fields and answers to unknown ids", () => {
    const fields = [{ ...field({ id: "a", required: true }), archivedAt: new Date() }, field({ id: "b", required: true })];
    expect(missingRequiredClientAnswers(fields, [stored("x", "1")])).toEqual(["b"]);
  });

  it("is clean with no fields", () => {
    expect(missingRequiredClientAnswers([], [])).toEqual([]);
  });

  it("names the first missing field in the booking sentence", () => {
    const fields = [field({ id: "a", label: "Shift", required: true }), field({ id: "b", label: "Notice", required: true })];
    expect(clientFieldsRequiredForInterviewSentence(fields, ["b", "a"])).toBe(
      'This client needs "Notice" before an interview can be booked. Fill in the client form.',
    );
    expect(clientFieldsRequiredForInterviewSentence(fields, [])).toBeNull();
    const optional = fields.map((f) => ({ ...f, required: false }));
    expect(clientFieldsRequiredForInterviewSentence(optional, ["a", "b"])).toBe(
      "The client form has no answers yet. Fill it in before an interview can be booked.",
    );
    expect(CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW).toBe("CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW");
  });
});

describe("clientFormGaps (T-2519, D-22519)", () => {
  const optional = (id: string) => ({ id, required: false });
  const needed = (id: string) => ({ id, required: true });
  const answer = (fieldId: string, value: string) => ({ fieldId, value });

  it("has no gap when the client asks nothing", () => {
    expect(clientFormGaps([], [])).toEqual([]);
    expect(clientFormGaps([{ ...needed("a"), archivedAt: new Date() }], [])).toEqual([]);
  });

  it("names the required fields with no answer, not the optional ones", () => {
    expect(clientFormGaps([needed("a"), optional("b"), needed("c")], [])).toEqual(["a", "c"]);
    expect(clientFormGaps([needed("a"), optional("b")], [answer("b", "x")])).toEqual(["a"]);
    expect(clientFormGaps([needed("a"), optional("b")], [answer("a", "x")])).toEqual([]);
  });

  it("names every live field while all are optional and none is answered; one answer fills the form", () => {
    expect(clientFormGaps([optional("a"), optional("b"), { ...optional("c"), archivedAt: new Date() }], [])).toEqual(["a", "b"]);
    expect(clientFormGaps([optional("a"), optional("b")], [answer("a", "  ")])).toEqual(["a", "b"]);
    expect(clientFormGaps([optional("a"), optional("b")], [answer("b", "x")])).toEqual([]);
  });
});

describe("the client form's candidate details (T-2540, D-22533)", () => {
  const full = { email: "deepa@example.com", education: "B.Com", experienceMonths: 0, dateOfBirth: "2000-03-31" };

  it("lists what the candidate lacks, in form order; a fresher's 0 months is an answer", () => {
    expect(missingClientFormDetails(full)).toEqual([]);
    expect(missingClientFormDetails({ ...full, dateOfBirth: new Date() })).toEqual([]);
    expect(missingClientFormDetails({ email: "", education: "  ", experienceMonths: null, dateOfBirth: null })).toEqual([
      "email",
      "education",
      "experienceMonths",
      "dateOfBirth",
    ]);
  });

  it("words one, two and more details", () => {
    expect(clientFormDetailList([])).toBe("");
    expect(clientFormDetailList(["email"])).toBe("email");
    expect(clientFormDetailList(["email", "education"])).toBe("email and qualification");
    expect(clientFormDetailList(["email", "experienceMonths", "dateOfBirth"])).toBe("email, experience and date of birth");
  });

  it("puts a required question before the details, and the details before an empty optional form", () => {
    const required = [field({ id: "a", label: "Shift", required: true })];
    const optional = [field({ id: "a", label: "Shift" })];
    const details = "The client form needs the candidate's email. Fill it in before the interview.";
    expect(clientFieldsRequiredForInterviewSentence(required, ["a"], ["email"])).toContain('"Shift"');
    expect(clientFieldsRequiredForInterviewSentence(optional, ["a"], ["email"])).toBe(details);
    expect(clientFieldsRequiredForInterviewSentence([], [], ["email"])).toBe(details);
  });
});

describe("moveNeedsClientForm (T-2535, D-22533)", () => {
  const none = { interviewRound: false, joining: false };
  const after: Stage[] = ["INTERVIEW_COMPLETED", "SELECTED", "JOINED"];

  it("asks on a move from before Interview scheduled past the interview, and on no other", () => {
    for (const from of STAGES.filter((s) => s !== "DROPPED")) {
      for (const to of STAGES) {
        const skips = after.includes(to) && STAGES.indexOf(from) < STAGES.indexOf("INTERVIEW_SCHEDULED");
        expect(moveNeedsClientForm(from, to, none), `${from} to ${to}`).toBe(skips);
      }
    }
  });

  it("asks from Dropped only with no round and no joining", () => {
    expect(moveNeedsClientForm("DROPPED", "SELECTED", none)).toBe(true);
    expect(moveNeedsClientForm("DROPPED", "SELECTED", { ...none, interviewRound: true })).toBe(false);
    expect(moveNeedsClientForm("DROPPED", "JOINED", { ...none, joining: true })).toBe(false);
    expect(moveNeedsClientForm("DROPPED", "SCREENING", none)).toBe(false);
  });
});
