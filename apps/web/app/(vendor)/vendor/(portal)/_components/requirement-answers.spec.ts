import { describe, expect, it, vi } from "vitest";
import type { AssignedRequirement } from "./queries";

vi.mock("@/lib/api/client", () => ({ api: {} }));

import { requirementPayload, toChoice } from "./requirement-answers";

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
    expect(requirementPayload(toChoice(job()), { q1: " YES " }, { "f-qual": "BA" })).toEqual({
      payload: { id: "r1", answers: [{ questionId: "q1", answer: "YES" }] },
    });
  });

  it("sends each required field: typed values, blanks as a clear, a number as a number", () => {
    const choice = toChoice(job({ requiredCustomFields: [qualification, bikes] }));
    expect(requirementPayload(choice, {}, { "f-qual": " B.Com ", "f-bikes": "2", other: "x" })).toEqual({
      payload: { id: "r1", answers: [], customFields: { "f-qual": "B.Com", "f-bikes": 2 } },
    });
    expect(requirementPayload(choice, {}, {})).toEqual({
      payload: { id: "r1", answers: [], customFields: { "f-qual": null, "f-bikes": null } },
    });
  });

  it("refuses a number field that is not a number, naming it, and sends nothing", () => {
    const choice = toChoice(job({ requiredCustomFields: [bikes] }));
    expect(requirementPayload(choice, {}, { "f-bikes": "two" })).toEqual({ errors: { "f-bikes": "Enter a number for Bikes." } });
  });
});
