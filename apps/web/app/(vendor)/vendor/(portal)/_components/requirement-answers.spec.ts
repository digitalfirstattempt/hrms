import { describe, expect, it, vi } from "vitest";
import type { AssignedRequirement } from "./queries";

vi.mock("@/lib/api/client", () => ({ api: {} }));

import { clientProblem, customFieldProblems, requirementPayload, toChoice } from "./requirement-answers";

const job = (over: Partial<AssignedRequirement> = {}): AssignedRequirement => ({
  id: "r1",
  title: "Cook",
  clientName: null,
  requiredSubmissionFields: [],
  location: "Pune",
  salaryMinPaise: null,
  salaryMaxPaise: null,
  salaryBasis: "MONTHLY_CTC",
  description: null,
  prescreenQuestions: [{ id: "q1", text: "Has a bike?", type: "YES_NO", mandatory: false }],
  requiredCustomFields: [],
  clientFields: [],
  jdFile: null,
  myResponse: null,
  ...over,
});

const qualification = { id: "f-qual", label: "Qualification", type: "TEXT" as const, options: [], hint: null };
const bikes = { id: "f-bikes", label: "Bikes", type: "NUMBER" as const, options: [], hint: null };

describe("toChoice (T-2406)", () => {
  it("carries the job's required custom fields", () => {
    expect(toChoice(job({ requiredCustomFields: [qualification] })).requiredCustomFields).toEqual([qualification]);
    expect(toChoice(job()).requiredCustomFields).toEqual([]);
  });
});

describe("requirementPayload (T-2406, D-22406)", () => {
  it("sends no customFields for a job without required fields, whatever was typed", () => {
    expect(requirementPayload(toChoice(job()), { q1: " YES " }, { "f-qual": "BA" }, {})).toEqual({
      payload: { id: "r1", answers: [{ questionId: "q1", answer: "YES" }] },
    });
  });

  it("sends each required field: typed values, blanks as a clear, a number as a number", () => {
    const choice = toChoice(job({ requiredCustomFields: [qualification, bikes] }));
    expect(requirementPayload(choice, {}, { "f-qual": " B.Com ", "f-bikes": "2", other: "x" }, {})).toEqual({
      payload: { id: "r1", answers: [], customFields: { "f-qual": "B.Com", "f-bikes": 2 } },
    });
    expect(requirementPayload(choice, {}, {}, {})).toEqual({
      payload: { id: "r1", answers: [], customFields: { "f-qual": null, "f-bikes": null } },
    });
  });

  it("refuses a number field that is not a number, naming it, and sends nothing", () => {
    const choice = toChoice(job({ requiredCustomFields: [bikes] }));
    expect(requirementPayload(choice, {}, { "f-bikes": "two" }, {})).toEqual({ errors: { "f-bikes": "Enter a number for Bikes." } });
  });
});

describe("customFieldProblems (T-2507)", () => {
  const fields = [qualification, bikes];

  it("names each required field that is blank or does not fit its type", () => {
    expect(customFieldProblems(fields, { "f-qual": "  ", "f-bikes": "two" })).toEqual({ "f-qual": "Fill in Qualification.", "f-bikes": "Enter a number for Bikes." });
    expect(customFieldProblems([{ ...qualification, type: "MULTISELECT" }], { "f-qual": [] })).toEqual({ "f-qual": "Fill in Qualification." });
  });

  it("is empty when all are filled, zero and No included, and with no fields", () => {
    expect(customFieldProblems([...fields, { ...bikes, id: "f-own", type: "BOOLEAN" }], { "f-qual": "BA", "f-bikes": "0", "f-own": "no" })).toEqual({});
    expect(customFieldProblems([], {})).toEqual({});
  });
});

describe("requirementPayload with the new field types (T-2419)", () => {
  const skills = { id: "f-skills", label: "Skills", type: "MULTISELECT" as const, options: ["Tandoor", "Wok"], hint: null };
  const site = { id: "f-site", label: "Site", type: "URL" as const, options: [], hint: null };
  const choice = toChoice(job({ requiredCustomFields: [skills, site] }));

  it("sends a ticked list and a link so a required several-choices field can be met", () => {
    expect(requirementPayload(choice, {}, { "f-skills": ["Wok"], "f-site": "https://x.in" }, {}).payload?.customFields).toEqual({
      "f-skills": ["Wok"],
      "f-site": "https://x.in",
    });
  });

  it("sends null for an unticked list and an empty link", () => {
    expect(requirementPayload(choice, {}, { "f-skills": [], "f-site": "" }, {}).payload?.customFields).toEqual({ "f-skills": null, "f-site": null });
  });
});

describe("the client's own questions (T-2457a, D-22502)", () => {
  const bike = { id: "c1", label: "Own bike?", type: "CHOICE" as const, options: ["Yes", "No"], required: true };
  const salary = { id: "c2", label: "Last salary", type: "NUMBER" as const, options: [], required: false };
  const choice = toChoice(job({ clientFields: [bike, salary] }));

  it("toChoice carries them", () => {
    expect(choice.clientFields).toEqual([bike, salary]);
  });

  it("clientProblem names a missing required answer, then a wrong one, and passes an unanswered optional one", () => {
    expect(clientProblem(choice.clientFields, {})).toBe('Answer "Own bike?".');
    expect(clientProblem(choice.clientFields, { c1: "  " })).toBe('Answer "Own bike?".');
    expect(clientProblem(choice.clientFields, { c1: "Maybe" })).toBe('Choose one of the options for "Own bike?".');
    expect(clientProblem(choice.clientFields, { c1: "Yes", c2: "lots" })).toBe('Enter a number for "Last salary".');
    expect(clientProblem(choice.clientFields, { c1: "Yes" })).toBeNull();
    expect(clientProblem([], {})).toBeNull();
  });

  it("the request carries the trimmed answers to this job's questions only, and no key without any", () => {
    expect(requirementPayload(choice, {}, {}, { c1: " Yes ", c2: " ", other: "x" }).payload).toEqual({ id: "r1", answers: [], clientFieldAnswers: { c1: "Yes" } });
    expect(requirementPayload(choice, {}, {}, {}).payload).toEqual({ id: "r1", answers: [] });
    expect(requirementPayload(toChoice(job()), {}, {}, { c1: "Yes" }).payload).toEqual({ id: "r1", answers: [] });
  });
});
