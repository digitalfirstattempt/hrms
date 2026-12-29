import { describe, expect, it } from "vitest";
import { CONTACT_OUTCOMES, ROLES } from "@fa/shared";
import {
  FLOW_STEPS,
  addToRequirementShown,
  clientAnswerRows,
  clientAnswersBody,
  clientFieldErrors,
  clientFieldsAnswered,
  clientFieldsOf,
  clientFormSummary,
  clientSource,
  fieldInputsBody,
  flowStep,
  interviewBookingBody,
  interviewProblem,
  mayAddToRequirement,
  mayFillClientForm,
  bookingDetails,
  clientFormGapText,
  missingClientFields,
  missingFieldsOf,
  showAddClient,
  showAddRequirement,
  stepShown,
  storedAnswerMap,
  toSubmissionFieldCandidate,
  withClientField,
  isClientFormRequired,
} from "./interested-flow";
import { ApiError } from "@/lib/api/errors";

const EMPTY = {
  currentCtcPaise: null,
  expectedCtcPaise: null,
  noticePeriodDays: null,
  currentLocation: null,
  dateOfBirth: null,
  skills: null,
  resume: null,
};
const RESUME = { fileName: "deepa.pdf", mimeType: "application/pdf" as const, sizeBytes: 10, uploadedAt: "2026-11-26T05:00:00.000Z" };
const file = (name: string, size: number) => ({ name, size }) as File;

describe("flowStep (T-2356)", () => {
  const base = { candidateId: "c", interested: true, clientId: "cl", requirementId: "r" };
  it("waits on a candidate, then an Interested one, then the client, then the requirement", () => {
    expect(flowStep({ ...base, candidateId: null })).toBe("candidate");
    expect(flowStep({ ...base, interested: false })).toBe("candidate");
    expect(flowStep({ ...base, clientId: null })).toBe("client");
    // A requirement left over without a client still waits on the client.
    expect(flowStep({ ...base, clientId: null, requirementId: "r" })).toBe("client");
    expect(flowStep({ ...base, requirementId: null })).toBe("requirement");
    expect(flowStep(base)).toBe("details");
  });

  it("every role waits on the client: the steps are candidate, client, requirement, details (T-2459)", () => {
    expect(FLOW_STEPS).toEqual(["candidate", "client", "requirement", "details"]);
    // No client means the client step, whatever else is set; the candidate gate still comes first.
    expect(flowStep({ candidateId: "c", interested: true, clientId: null, requirementId: null })).toBe("client");
    expect(flowStep({ candidateId: null, interested: true, clientId: null, requirementId: null })).toBe("candidate");
    expect(flowStep({ candidateId: "c", interested: false, clientId: null, requirementId: "r" })).toBe("candidate");
  });

  it("keeps every step up to the current one on screen", () => {
    expect(stepShown("candidate", "candidate")).toBe(true);
    expect(stepShown("candidate", "client")).toBe(false);
    expect(stepShown("requirement", "client")).toBe(true);
    expect(stepShown("requirement", "details")).toBe(false);
    expect(stepShown("details", "requirement")).toBe(true);
    expect(stepShown("details", "details")).toBe(true);
  });
});

describe("client step gating (T-2459)", () => {
  it("lists clients from GET /clients with clients.view, else from the caller's open requirements", () => {
    expect(clientSource(true)).toBe("clients");
    expect(clientSource(false)).toBe("requirements");
  });

  it("offers Add client only with clients.create", () => {
    expect(showAddClient(true)).toBe(true);
    expect(showAddClient(false)).toBe(false);
  });

  it("offers Add requirement only with requirements.create and a chosen client", () => {
    expect(showAddRequirement(true, true)).toBe(true);
    expect(showAddRequirement(true, false)).toBe(false);
    expect(showAddRequirement(false, true)).toBe(false);
    expect(showAddRequirement(false, false)).toBe(false);
  });
});

describe("missing client fields (T-2356)", () => {
  it("maps the response's resume to a key and keeps the rest", () => {
    expect(toSubmissionFieldCandidate({ ...EMPTY, resume: RESUME, currentCtcPaise: 0 })).toMatchObject({ resumeKey: "deepa.pdf", currentCtcPaise: 0 });
    expect(toSubmissionFieldCandidate(EMPTY).resumeKey).toBeNull();
  });

  it("is null while the candidate loads", () => {
    expect(missingFieldsOf(undefined, ["resume"])).toBeNull();
  });

  it("lists the required fields not filled, in allow-list order, ignoring unknown keys", () => {
    expect(missingFieldsOf(EMPTY, ["resume", "skills", "currentCtc", "favouriteColour"])).toEqual(["currentCtc", "skills", "resume"]);
  });

  it("counts blank text as missing and zero as filled", () => {
    const candidate = { ...EMPTY, currentLocation: "  ", skills: "Excel", currentCtcPaise: 0, noticePeriodDays: 0, resume: RESUME };
    expect(missingFieldsOf(candidate, ["currentLocation", "skills", "currentCtc", "noticePeriod", "resume"])).toEqual(["currentLocation"]);
  });

  it("is empty when the client requires nothing", () => {
    expect(missingFieldsOf(EMPTY, [])).toEqual([]);
  });
});

describe("fieldInputsBody (T-2356)", () => {
  it("turns the inputs into the PATCH body: rupees to paise, days, trimmed text", () => {
    const { body, errors } = fieldInputsBody(["currentCtc", "expectedCtc", "noticePeriod", "currentLocation", "dateOfBirth", "skills"], {
      currentCtc: "4,50,000.5",
      expectedCtc: "0",
      noticePeriod: "30",
      currentLocation: " Pune ",
      dateOfBirth: "1998-02-28",
      skills: " Tally ",
    });
    expect(errors).toEqual({});
    expect(body).toEqual({
      currentCtcPaise: 45000050,
      expectedCtcPaise: 0,
      noticePeriodDays: 30,
      currentLocation: "Pune",
      dateOfBirth: "1998-02-28",
      skills: "Tally",
    });
  });

  it("sends only the missing fields", () => {
    expect(fieldInputsBody(["skills"], { skills: "Excel", currentLocation: "Pune" }).body).toEqual({ skills: "Excel" });
  });

  it("has no body when nothing is missing or only the resume is", () => {
    expect(fieldInputsBody([], {})).toEqual({ body: null, errors: {} });
    expect(fieldInputsBody(["resume"], { resume: file("cv.pdf", 100) })).toEqual({ body: null, errors: {} });
  });

  it("requires every missing field, blank text included", () => {
    const { body, errors } = fieldInputsBody(["currentCtc", "currentLocation", "dateOfBirth", "skills"], { currentLocation: "   " });
    expect(body).toBeNull();
    expect(errors).toEqual({
      currentCtc: "Enter the current CTC.",
      currentLocation: "Enter the current location.",
      dateOfBirth: "Enter the date of birth.",
      skills: "Enter the skills.",
    });
  });

  it("refuses an amount that is not rupees with at most two decimals", () => {
    expect(fieldInputsBody(["currentCtc"], { currentCtc: "4.505" }).errors.currentCtc).toMatch(/amount in rupees/);
    expect(fieldInputsBody(["expectedCtc"], { expectedCtc: "-1" }).errors.expectedCtc).toMatch(/amount in rupees/);
  });

  it("takes notice from 0 to 365 whole days", () => {
    expect(fieldInputsBody(["noticePeriod"], { noticePeriod: "0" }).body).toEqual({ noticePeriodDays: 0 });
    expect(fieldInputsBody(["noticePeriod"], { noticePeriod: "365" }).body).toEqual({ noticePeriodDays: 365 });
    for (const bad of ["366", "-1", "1.5", "abc"]) {
      expect(fieldInputsBody(["noticePeriod"], { noticePeriod: bad }).errors.noticePeriod).toMatch(/whole days, 0 to 365/);
    }
  });

  it("needs a resume file the API takes", () => {
    expect(fieldInputsBody(["resume"], {}).errors.resume).toBe("Choose the resume file.");
    expect(fieldInputsBody(["resume"], { resume: null }).errors.resume).toBe("Choose the resume file.");
    expect(fieldInputsBody(["resume"], { resume: file("cv.png", 10) }).errors.resume).toMatch(/PDF, DOC or DOCX/);
    expect(fieldInputsBody(["resume"], { resume: file("cv.pdf", 0) }).errors.resume).toMatch(/empty/);
  });
});

describe("mayAddToRequirement (T-2356a)", () => {
  it("lets the recruiting roles add a candidate that is not archived", () => {
    for (const role of ["BOSS", "MANAGER", "TL", "RECRUITER"] as const) expect(mayAddToRequirement(role, false)).toBe(true);
  });

  it("refuses Accounts and every other role outside the submission roles", () => {
    expect(mayAddToRequirement("ACCOUNTS", false)).toBe(false);
    for (const role of ROLES.filter((r) => !["BOSS", "MANAGER", "TL", "RECRUITER"].includes(r))) expect(mayAddToRequirement(role, false)).toBe(false);
  });

  it("refuses an archived candidate for every role", () => {
    for (const role of ROLES) expect(mayAddToRequirement(role, true)).toBe(false);
  });
});

describe("addToRequirementShown (T-2356a)", () => {
  const base = { role: "RECRUITER" as const, archived: false, gate: { lastContactOutcome: "INTERESTED" as const, needsInterested: true } };

  it("shows when the newest contact is Interested and the person may add", () => {
    expect(addToRequirementShown(base)).toBe(true);
    expect(addToRequirementShown({ ...base, role: "BOSS" })).toBe(true);
  });

  it("hides for every other newest outcome", () => {
    for (const outcome of CONTACT_OUTCOMES.filter((o) => o !== "INTERESTED")) expect(addToRequirementShown({ ...base, gate: { lastContactOutcome: outcome, needsInterested: true } })).toBe(false);
  });

  it("hides when there is no contact yet or the gate is still loading", () => {
    expect(addToRequirementShown({ ...base, gate: { lastContactOutcome: null, needsInterested: true } })).toBe(false);
    expect(addToRequirementShown({ ...base, gate: undefined })).toBe(false);
  });

  it("shows for a vendor's candidate with no contact, who needs no Interested (T-2538, D-22533)", () => {
    const gate = { lastContactOutcome: null, needsInterested: false };
    expect(addToRequirementShown({ ...base, gate })).toBe(true);
    expect(addToRequirementShown({ ...base, gate, role: "ACCOUNTS" })).toBe(false);
  });

  it("hides without permission or on an archived candidate, even when Interested", () => {
    expect(addToRequirementShown({ ...base, role: "ACCOUNTS" })).toBe(false);
    expect(addToRequirementShown({ ...base, archived: true })).toBe(false);
  });
});

describe("interviewProblem (T-2442)", () => {
  it("is fine with nothing, a date alone, or a date with time and mode", () => {
    expect(interviewProblem("", "", "")).toBeUndefined();
    expect(interviewProblem("2099-12-01", "", "")).toBeUndefined();
    expect(interviewProblem("2099-12-01", "10:30", "VIDEO")).toBeUndefined();
  });

  it("refuses a time or a mode without a date", () => {
    expect(interviewProblem("", "10:30", "")).toBe("Give the interview date, or clear the time and mode.");
    expect(interviewProblem("", "", "VIDEO")).toBe("Give the interview date, or clear the time and mode.");
  });
});

describe("client's own submission fields (T-2457)", () => {
  const fields = [
    { id: "a", label: "Notice served", type: "TEXT" as const, options: [], required: true },
    { id: "b", label: "Years", type: "NUMBER" as const, options: [], required: false },
    { id: "c", label: "Free from", type: "DATE" as const, options: [], required: false },
    { id: "d", label: "Shift", type: "CHOICE" as const, options: ["Day"], required: true },
  ];

  it("reads the fields off the picked requirement, none before a pick or for a client without any", () => {
    expect(clientFieldsOf(null)).toEqual([]);
    expect(clientFieldsOf(undefined)).toEqual([]);
    expect(clientFieldsOf({ id: "r", title: "Cook", detail: "" })).toEqual([]);
    expect(clientFieldsOf({ id: "r", title: "Cook", detail: "", clientFields: fields })).toBe(fields);
  });

  it("names each missing required field and each answer that does not fit", () => {
    expect(clientFieldErrors(fields, { b: "x", c: "2027-02-30", d: "Night" })).toEqual({
      a: 'Answer "Notice served".',
      b: 'Enter a number for "Years".',
      c: 'Enter a date for "Free from".',
      d: 'Choose one of the options for "Shift".',
    });
    expect(clientFieldErrors(fields, { a: "Yes", d: "Day" })).toEqual({});
    expect(clientFieldErrors([], {})).toEqual({});
  });

  it("is answered only when every required field has a non-blank answer", () => {
    expect(clientFieldsAnswered(fields, { a: "Yes" })).toBe(false);
    expect(clientFieldsAnswered(fields, { a: " ", d: "Day" })).toBe(false);
    expect(clientFieldsAnswered(fields, { a: "Yes", d: "Day" })).toBe(true);
    expect(clientFieldsAnswered([], {})).toBe(true);
  });

  it("sends the trimmed answers to this client's fields only, or nothing", () => {
    expect(clientAnswersBody(fields, { a: " Yes ", b: "", old: "x" })).toEqual({ a: "Yes" });
    expect(clientAnswersBody(fields, { b: "  " })).toBeUndefined();
    expect(clientAnswersBody([], { a: "Yes" })).toBeUndefined();
  });
});

describe("clientAnswerRows (T-2457)", () => {
  it("prints a date as a business date and the rest as given, in stored order", () => {
    expect(
      clientAnswerRows([
        { fieldId: "a", label: "Free from", type: "DATE", value: "2026-10-09" },
        { fieldId: "b", label: "Shift", type: "CHOICE", value: "Night" },
        { fieldId: "c", label: "Years", type: "NUMBER", value: "4.5" },
      ]),
    ).toEqual([
      { label: "Free from", value: "9 Oct 2026" },
      { label: "Shift", value: "Night" },
      { label: "Years", value: "4.5" },
    ]);
    expect(clientAnswerRows([])).toEqual([]);
  });
});

describe("interviewProblem with the interviewer and place (T-2458)", () => {
  it("is fine with a date and any details", () => {
    expect(interviewProblem("2099-12-01", "", "IN_PERSON", { interviewer: "Deepa", location: "Pune office" })).toBeUndefined();
  });

  it("refuses an interviewer or a place without a date", () => {
    const sentence = "Give the interview date, or clear the other interview details.";
    expect(interviewProblem("", "", "", { interviewer: "Deepa" })).toBe(sentence);
    expect(interviewProblem("", "", "IN_PERSON", { location: "Pune office" })).toBe(sentence);
  });

  it("ignores blank details", () => {
    expect(interviewProblem("", "", "", { interviewer: "   ", location: "" })).toBeUndefined();
  });
});

describe("interviewBookingBody (T-2458)", () => {
  const booking = { day: "2099-12-01", time: "10:30", mode: "IN_PERSON" as const, interviewer: " Deepa ", location: " Pune office " };

  it("sends nothing without a date, whatever else is typed", () => {
    expect(interviewBookingBody({ ...booking, day: "" })).toEqual({});
  });

  it("sends the India time, mode, trimmed interviewer and place for an in-person round", () => {
    expect(interviewBookingBody(booking)).toEqual({
      interviewAt: "2099-12-01T05:00:00.000Z",
      interviewMode: "IN_PERSON",
      interviewerName: "Deepa",
      interviewLocation: "Pune office",
    });
  });

  it("sends a day-only round with blanks as null", () => {
    expect(interviewBookingBody({ day: "2099-12-31", time: "", mode: "", interviewer: "  ", location: "" })).toEqual({
      interviewAt: "2099-12-31",
      interviewMode: null,
      interviewerName: null,
      interviewLocation: null,
    });
  });

  it("drops a place typed before the mode changed away from in person", () => {
    expect(interviewBookingBody({ ...booking, mode: "VIDEO" }).interviewLocation).toBeNull();
    expect(interviewBookingBody({ ...booking, mode: "" }).interviewLocation).toBeNull();
  });
});

describe("withClientField (T-2460)", () => {
  const shift = { id: "f1", label: "Shift", type: "CHOICE" as const, options: ["Day", "Night"], required: false };
  const night = { id: "f9", label: "Night shifts", type: "TEXT" as const, options: [], required: true };
  const requirement = { id: "req1", title: "Cook", detail: "REQ-0001 · Acme", clientId: "cl1", requiredFields: ["resume"], clientFields: [shift] };

  it("adds a new field last and keeps the rest of the option", () => {
    expect(withClientField(requirement, night)).toEqual({ ...requirement, clientFields: [shift, night] });
  });

  it("replaces a field with the same id in place", () => {
    const edited = { ...shift, label: "Shift pattern", required: true };
    expect(withClientField({ ...requirement, clientFields: [shift, night] }, edited)?.clientFields).toEqual([edited, night]);
  });

  it("starts the list when the requirement had no client fields", () => {
    expect(withClientField({ id: "req2", title: "Baker", detail: "" }, night)?.clientFields).toEqual([night]);
  });

  it("keeps only the rule's keys (the API's position is dropped)", () => {
    expect(withClientField(requirement, { ...night, position: 3 } as typeof night)?.clientFields?.[1]).toEqual(night);
  });

  it("does not change the option it was given", () => {
    withClientField(requirement, night);
    expect(requirement.clientFields).toEqual([shift]);
  });

  it("a null requirement stays null", () => {
    expect(withClientField(null, night)).toBeNull();
  });

  it("a new required field with no answer then blocks the put-forward", () => {
    const fields = clientFieldsOf(withClientField(requirement, night));
    expect(clientFieldsAnswered(fields, {})).toBe(false);
    expect(clientFieldErrors(fields, {})).toEqual({ f9: 'Answer "Night shifts".' });
    expect(clientFieldsAnswered(fields, { f9: "Yes" })).toBe(true);
  });
});

describe("client form after the put-forward (T-2465)", () => {
  const field = (id: string, required: boolean) => ({ id, label: id.toUpperCase(), type: "TEXT" as const, options: [], required, position: 0 });
  const answer = (fieldId: string, value: string) => ({ fieldId, label: fieldId.toUpperCase(), type: "TEXT" as const, value });
  const fields = [field("a", true), field("b", false), field("c", true)];

  it("lists the required fields without a stored answer, in form order", () => {
    expect(missingClientFields(fields, []).map((f) => f.id)).toEqual(["a", "c"]);
    expect(missingClientFields(fields, [answer("c", "x")]).map((f) => f.id)).toEqual(["a"]);
    expect(missingClientFields(fields, [answer("a", "x"), answer("c", "y")])).toEqual([]);
  });

  it("reads a blank stored answer as missing and ignores answers to removed fields", () => {
    expect(missingClientFields(fields, [answer("a", "  "), answer("gone", "x"), answer("c", "y")]).map((f) => f.id)).toEqual(["a"]);
    expect(missingClientFields([], [answer("a", "x")])).toEqual([]);
  });

  it("lists every field while all are optional and none is answered (T-2519)", () => {
    const optional = [field("a", false), field("b", false)];
    expect(missingClientFields(optional, []).map((f) => f.id)).toEqual(["a", "b"]);
    expect(missingClientFields(optional, [answer("b", "x")])).toEqual([]);
  });

  it("names the required gaps, and says an optional form has no answers yet (T-2519)", () => {
    const form = { clientFields: fields, clientFieldAnswers: [], missingCandidateDetails: [] };
    expect(clientFormGapText(form)).toBe("The client form is missing A, C.");
    expect(clientFormGapText({ ...form, clientFields: [field("b", false)] })).toBe("The client form has no answers yet.");
    expect(clientFormGapText({ ...form, clientFieldAnswers: [answer("a", "x"), answer("c", "y")] })).toBeNull();
  });

  it("names the details the candidate lacks, also when the client asks nothing (T-2540)", () => {
    const form = { clientFields: [], clientFieldAnswers: [], missingCandidateDetails: ["email" as const, "dateOfBirth" as const] };
    expect(clientFormGapText(form)).toBe("The client form needs the candidate's email and date of birth.");
    expect(clientFormGapText({ ...form, clientFields: fields })).toBe("The client form is missing A, C. The client form needs the candidate's email and date of birth.");
  });

  it("asks for the details only with a booking, and the date of birth once (T-2540)", () => {
    const candidate = { email: null, education: "B.Com", experienceMonths: null, dateOfBirth: null };
    expect(bookingDetails(candidate, [], false)).toEqual([]);
    expect(bookingDetails(undefined, null, true)).toEqual([]);
    expect(bookingDetails(candidate, null, true)).toEqual(["email", "experienceMonths", "dateOfBirth"]);
    expect(bookingDetails(candidate, ["dateOfBirth"], true)).toEqual(["email", "experienceMonths"]);
  });

  it("starts the form from the stored answers by field id", () => {
    expect(storedAnswerMap([answer("a", "x"), answer("c", "y")])).toEqual({ a: "x", c: "y" });
    expect(storedAnswerMap([])).toEqual({});
  });

  it("offers Fill client form while the client asks something and the candidate is not dropped", () => {
    expect(mayFillClientForm({ stage: "INTERVIEW_SCHEDULED", clientFields: fields, missingCandidateDetails: [] })).toBe(true);
    expect(mayFillClientForm({ stage: "DROPPED", clientFields: fields, missingCandidateDetails: [] })).toBe(false);
    expect(mayFillClientForm({ stage: "INTERESTED", clientFields: [], missingCandidateDetails: [] })).toBe(false);
    expect(mayFillClientForm({ stage: "INTERESTED", clientFields: [], missingCandidateDetails: ["email"] })).toBe(true);
    expect(mayFillClientForm({ stage: "DROPPED", clientFields: [], missingCandidateDetails: ["email"] })).toBe(false);
  });
});

describe("clientFormSummary (T-2467)", () => {
  const base = {
    name: "Deepa",
    phone: "9876543210",
    email: null,
    education: null,
    dateOfBirth: null,
    currentLocation: null,
    experienceMonths: null,
    currentCompany: null,
    sector: null,
    currentCtcPaise: null,
    expectedCtcPaise: null,
    noticePeriodDays: null,
    owner: { id: "u1", name: "Deepa Recruiter" },
    vendor: null,
    vendorSeat: null,
  };

  it("lists the basics in the client form's order with the requirement last", () => {
    const rows = clientFormSummary(
      {
        ...base,
        email: "d@example.test",
        education: "MBA",
        dateOfBirth: "2000-12-31",
        currentLocation: "Pune",
        experienceMonths: 14,
        currentCompany: "Deepa Foods",
        sector: "Banking",
        currentCtcPaise: 45000000,
        expectedCtcPaise: 60000050,
        noticePeriodDays: 30,
      },
      "Teller",
    );
    expect(rows).toEqual([
      { label: "Name", value: "Deepa" },
      { label: "Phone", value: "9876543210" },
      { label: "Email", value: "d@example.test" },
      { label: "Qualification", value: "MBA" },
      { label: "Date of birth", value: "31 Dec 2000" },
      { label: "Location", value: "Pune" },
      { label: "Experience", value: "1.2 yrs" },
      { label: "Current company", value: "Deepa Foods" },
      { label: "Industry", value: "Banking" },
      { label: "Current CTC", value: "₹4,50,000 a year" },
      { label: "Expected CTC", value: "₹6,00,000.50 a year" },
      { label: "Notice period", value: "30 days" },
      { label: "Reference", value: "Recruiter: Deepa Recruiter" },
      { label: "Requirement", value: "Teller" },
    ]);
  });

  it("keeps unknown values null and shows Fresher for zero months", () => {
    const rows = clientFormSummary(base, "Teller");
    expect(rows.filter((r) => r.value === null).map((r) => r.label)).toEqual([
      "Email",
      "Qualification",
      "Date of birth",
      "Location",
      "Experience",
      "Current company",
      "Industry",
      "Current CTC",
      "Expected CTC",
      "Notice period",
    ]);
    expect(clientFormSummary({ ...base, experienceMonths: 0 }, "Teller").find((r) => r.label === "Experience")?.value).toBe("Fresher");
  });

  it("keeps the 14 rows in order for a candidate with only some details (T-2564)", () => {
    const rows = clientFormSummary({ ...base, education: "B.Com", dateOfBirth: "2000-12-31", noticePeriodDays: 15 }, "Teller");
    expect(rows).toHaveLength(14);
    expect(rows.filter((r) => r.value !== null)).toEqual([
      { label: "Name", value: "Deepa" },
      { label: "Phone", value: "9876543210" },
      { label: "Qualification", value: "B.Com" },
      { label: "Date of birth", value: "31 Dec 2000" },
      { label: "Notice period", value: "15 days" },
      { label: "Reference", value: "Recruiter: Deepa Recruiter" },
      { label: "Requirement", value: "Teller" },
    ]);
  });

  it("tells zero from unknown for pay and notice (T-2510)", () => {
    const value = (over: object, label: string) => clientFormSummary({ ...base, ...over }, "Teller").find((r) => r.label === label)?.value;
    expect(value({ currentCtcPaise: 0 }, "Current CTC")).toBe("₹0 a year");
    expect(value({ noticePeriodDays: 0 }, "Notice period")).toBe("Immediate");
    expect(value({ noticePeriodDays: 1 }, "Notice period")).toBe("1 day");
  });

  it("names the vendor, with the seat when there is one, instead of the recruiter", () => {
    const vendor = { id: "v1", code: 1, name: "Deepa Staffing" };
    expect(clientFormSummary({ ...base, vendor }, "Teller").find((r) => r.label === "Reference")?.value).toBe("Vendor: Deepa Staffing");
    expect(clientFormSummary({ ...base, vendor, vendorSeat: { id: "s1", name: "Deepa Seat" } }, "Teller").find((r) => r.label === "Reference")?.value).toBe("Vendor: Deepa Staffing (Deepa Seat)");
  });
});

describe("isClientFormRequired (T-2479, D-22479)", () => {
  it("is true only for the 409 client form refusal", () => {
    expect(isClientFormRequired(new ApiError(409, ["x"], "CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW"))).toBe(true);
    expect(isClientFormRequired(new ApiError(409, ["x"]))).toBe(false);
    expect(isClientFormRequired(new ApiError(400, ["x"], "CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW"))).toBe(false);
    expect(isClientFormRequired(new ApiError(400, ["x"], "CLIENT_FIELDS_MISSING"))).toBe(false);
    expect(isClientFormRequired(new Error("x"))).toBe(false);
    expect(isClientFormRequired(null)).toBe(false);
  });
});
