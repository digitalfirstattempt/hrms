import { describe, expect, it, vi } from "vitest";
import type { PickerOption } from "@/components/patterns/option-picker";
import { ApiError } from "@/lib/api/errors";
import type { Submission } from "../pipeline/_components/queries";
import {
  CANDIDATE_STATUS_LABEL,
  CANDIDATE_STATUSES,
  EMPTY_STATUS_CHOICE,
  missingFieldsSentence,
  saveStatus,
  statusContactBody,
  statusDoneMessage,
  statusFailedMessage,
  statusNextText,
  statusProblems,
  statusReviewRows,
  statusNeedsReason,
  statusSubmissionBody,
  wizardMissingFields,
  type StatusChoice,
} from "./candidate-status";

const REQ: PickerOption = { id: "r1", title: "Accountant", detail: "REQ-0001 · Deepa Textiles", requiredFields: ["currentCtc", "resume"] };
const interested = (extra: Partial<StatusChoice> = {}): StatusChoice => ({ ...EMPTY_STATUS_CHOICE, status: "INTERESTED", requirement: REQ, ...extra });
const notInterested = (extra: Partial<StatusChoice> = {}): StatusChoice => ({ ...EMPTY_STATUS_CHOICE, status: "NOT_INTERESTED", reason: "Happy where they are", ...extra });
const SUBMISSION = { id: "s1", candidate: { name: "Deepa" }, requirement: { title: "Accountant" } } as Submission;
const textOf = (values: Record<string, string>) => (name: string) => values[name] ?? "";

describe("candidate statuses (T-2442)", () => {
  it("offers Not asked yet and every first-call outcome, each with the shared label (T-2458)", () => {
    expect(CANDIDATE_STATUSES).toEqual(["unset", "INTERESTED", "NOT_INTERESTED", "CALL_BACK_LATER", "NO_RESPONSE", "NOT_CONNECTED", "CONTACTED"]);
    for (const status of CANDIDATE_STATUSES) expect(CANDIDATE_STATUS_LABEL[status]).toBeTruthy();
    expect(CANDIDATE_STATUS_LABEL.unset).toBe("Not asked yet");
    expect(CANDIDATE_STATUS_LABEL.CALL_BACK_LATER).toBe("Call back later");
    expect(CANDIDATE_STATUS_LABEL.NOT_CONNECTED).toBe("Not connected");
    expect(CANDIDATE_STATUS_LABEL.CONTACTED).toBe("Connected");
    expect(EMPTY_STATUS_CHOICE.status).toBe("unset");
    expect(EMPTY_STATUS_CHOICE.interviewer).toBe("");
    expect(EMPTY_STATUS_CHOICE.interviewLocation).toBe("");
  });

  it("asks a reason for every status but Not asked yet and Interested", () => {
    expect(CANDIDATE_STATUSES.filter(statusNeedsReason)).toEqual(["NOT_INTERESTED", "CALL_BACK_LATER", "NO_RESPONSE", "NOT_CONNECTED", "CONTACTED"]);
  });
});

describe("the other first-call outcomes (T-2458)", () => {
  const other = (status: StatusChoice["status"], extra: Partial<StatusChoice> = {}): StatusChoice => ({ ...EMPTY_STATUS_CHOICE, status, reason: "Switched off", ...extra });

  it.each([
    ["CALL_BACK_LATER", "Call back later"],
    ["NO_RESPONSE", "No response"],
    ["NOT_CONNECTED", "Not connected"],
    ["CONTACTED", "Connected"],
  ] as const)("logs %s with the reason and puts nobody forward", (status, label) => {
    expect(statusProblems(other(status, { reason: " " }), ["currentCtc"])).toEqual({ statusReason: `Give a reason for ${label}.` });
    expect(statusProblems(other(status), [])).toEqual({});
    expect(statusContactBody(other(status, { channel: "SMS", reason: "  Switched off " }))).toEqual({ channel: "SMS", outcome: status, note: "Switched off" });
    expect(statusSubmissionBody("c1", other(status, { requirement: REQ }))).toBeNull();
    expect(statusReviewRows(other(status))).toEqual([
      { label: "Status", value: `${label} (Call)` },
      { label: "Reason", value: "Switched off" },
    ]);
    expect(statusNextText(other(status))).toBe(`The candidate is added with the outcome ${label} and opens in the list. Log the next call from there.`);
    expect(statusDoneMessage("Deepa", other(status), null)).toBe(`Deepa added as ${label}.`);
    expect(statusFailedMessage("Deepa", other(status), "No.")).toMatch(/saved without the status/);
  });

  it("logs the outcome through saveStatus and never creates a submission", async () => {
    const d = { logContact: vi.fn().mockResolvedValue({}), createSubmission: vi.fn() };
    expect(await saveStatus(d, "c1", other("NO_RESPONSE", { requirement: REQ }))).toEqual({ ok: true, submission: null });
    expect(d.logContact).toHaveBeenCalledExactlyOnceWith({ id: "c1", channel: "CALL", outcome: "NO_RESPONSE", note: "Switched off" });
    expect(d.createSubmission).not.toHaveBeenCalled();
  });
});

describe("the interviewer and place (T-2458)", () => {
  it("sends the interviewer, and the place only for an in-person round", () => {
    expect(statusSubmissionBody("c1", interested({ interviewDay: "2099-12-31", interviewMode: "IN_PERSON", interviewer: " Deepa ", interviewLocation: " Pune office " }))).toMatchObject({
      interviewerName: "Deepa",
      interviewLocation: "Pune office",
    });
    expect(statusSubmissionBody("c1", interested({ interviewDay: "2099-12-31", interviewMode: "VIDEO", interviewLocation: "Pune office" }))).toMatchObject({
      interviewerName: null,
      interviewLocation: null,
    });
  });

  it("refuses an interviewer or an in-person place without a date, but not a hidden place", () => {
    const sentence = "Give the interview date, or clear the other interview details.";
    expect(statusProblems(interested({ interviewer: "Deepa" }), [])).toEqual({ interview: sentence });
    expect(statusProblems(interested({ interviewMode: "IN_PERSON", interviewLocation: "Pune office" }), [])).toEqual({ interview: sentence });
    expect(statusProblems(interested({ interviewMode: "VIDEO", interviewLocation: "Pune office" }), [])).toEqual({ interview: "Give the interview date, or clear the time and mode." });
  });

  it("shows the interviewer and the in-person place on the review", () => {
    expect(statusReviewRows(interested({ interviewDay: "2099-12-01", interviewTime: "10:30", interviewMode: "IN_PERSON", interviewer: "Deepa", interviewLocation: "Pune office" }))[2]).toEqual({
      label: "Interview",
      value: "1 Dec 2099, 10:30 with Deepa at Pune office",
    });
    expect(statusReviewRows(interested({ interviewDay: "2099-12-01", interviewMode: "PHONE", interviewLocation: "Pune office" }))[2]).toEqual({
      label: "Interview",
      value: "1 Dec 2099, time not set",
    });
  });
});

describe("wizardMissingFields", () => {
  it("is empty when the client requires nothing", () => {
    expect(wizardMissingFields(textOf({}), null, [])).toEqual([]);
  });

  it("lists every required field left empty, in allow-list order", () => {
    expect(wizardMissingFields(textOf({}), null, ["resume", "currentCtc", "noticePeriod"])).toEqual(["currentCtc", "noticePeriod", "resume"]);
  });

  it("reads the typed text and the chosen resume; zero counts as filled", () => {
    const text = textOf({ currentCtc: "0", expectedCtc: "550000", noticePeriodDays: "0", currentLocation: "Pune", dateOfBirth: "1998-04-01", skills: "Tally" });
    expect(wizardMissingFields(text, "deepa.pdf", ["currentCtc", "expectedCtc", "noticePeriod", "currentLocation", "dateOfBirth", "skills", "resume"])).toEqual([]);
  });

  it("counts a figure the step checks refuse as empty", () => {
    const text = textOf({ currentCtc: "abc", noticePeriodDays: "2.5" });
    expect(wizardMissingFields(text, null, ["currentCtc", "noticePeriod"])).toEqual(["currentCtc", "noticePeriod"]);
  });

  it("ignores keys outside the allow-list", () => {
    expect(wizardMissingFields(textOf({}), null, ["shoeSize"])).toEqual([]);
  });
});

describe("missingFieldsSentence", () => {
  it("is null when nothing is missing", () => {
    expect(missingFieldsSentence([])).toBeNull();
  });

  it("names one field as it", () => {
    expect(missingFieldsSentence(["currentCtc"])).toBe(
      "The client needs the candidate's current CTC before they are put forward. Fill it in the earlier steps or choose the resume above.",
    );
  });

  it("joins several fields with commas and a final and", () => {
    expect(missingFieldsSentence(["currentCtc", "noticePeriod", "resume"])).toMatch(/current CTC, notice period and resume before .* Fill them/);
  });
});

describe("statusProblems", () => {
  it("names the client form details an interview needs, beside the client's own fields (T-2540)", () => {
    const choice = interested({ interviewDay: "2099-12-01" });
    expect(statusProblems(choice, [], ["email"]).requiredFields).toBe("The client form needs the candidate's email before an interview is booked. Fill it in the earlier steps.");
    const both = statusProblems(choice, ["currentCtc"], ["email", "education"]).requiredFields;
    expect(both).toContain("current CTC");
    expect(both).toContain("email and qualification before an interview is booked. Fill them in the earlier steps.");
    expect(statusProblems(choice, []).requiredFields).toBeUndefined();
  });

  it("has nothing to say when the status is not asked", () => {
    expect(statusProblems(EMPTY_STATUS_CHOICE, ["currentCtc"])).toEqual({});
  });

  it("asks a reason for Not interested, and only a reason", () => {
    expect(statusProblems(notInterested({ reason: "  " }), ["currentCtc"])).toEqual({ statusReason: "Give a reason for Not interested." });
    expect(statusProblems(notInterested(), [])).toEqual({});
  });

  it("asks a requirement for Interested before anything else", () => {
    expect(statusProblems(interested({ requirement: null, interviewTime: "10:00" }), ["currentCtc"])).toEqual({ requirement: "Choose a requirement." });
  });

  it("passes Interested with a requirement whose client requires nothing missing", () => {
    expect(statusProblems(interested(), [])).toEqual({});
  });

  it("names the client's fields still missing", () => {
    expect(statusProblems(interested(), ["currentCtc"]).requiredFields).toMatch(/current CTC/);
  });

  it("refuses an interview time or mode without a date", () => {
    expect(statusProblems(interested({ interviewMode: "VIDEO" }), [])).toEqual({ interview: "Give the interview date, or clear the time and mode." });
    expect(statusProblems(interested({ interviewDay: "2099-12-01", interviewMode: "VIDEO" }), [])).toEqual({});
  });

  it("does not ask a reason for Interested", () => {
    expect(statusProblems(interested({ reason: "" }), [])).toEqual({});
  });
});

describe("statusContactBody", () => {
  it("is null when the status is not asked", () => {
    expect(statusContactBody(EMPTY_STATUS_CHOICE)).toBeNull();
  });

  it("logs Interested with the channel and no note, even with old reason text", () => {
    expect(statusContactBody(interested({ channel: "WHATSAPP", reason: "left over" }))).toEqual({ channel: "WHATSAPP", outcome: "INTERESTED", note: null });
  });

  it("logs Not interested with the trimmed reason", () => {
    expect(statusContactBody(notInterested({ reason: "  Happy where they are  " }))).toEqual({ channel: "CALL", outcome: "NOT_INTERESTED", note: "Happy where they are" });
  });

  it("sends a null note for a blank reason (the API answers with its own sentence)", () => {
    expect(statusContactBody(notInterested({ reason: " " }))?.note).toBeNull();
  });
});

describe("statusSubmissionBody", () => {
  it("is null unless Interested with a requirement", () => {
    expect(statusSubmissionBody("c1", EMPTY_STATUS_CHOICE)).toBeNull();
    expect(statusSubmissionBody("c1", notInterested())).toBeNull();
    expect(statusSubmissionBody("c1", interested({ requirement: null }))).toBeNull();
  });

  it("puts the candidate forward without an interview when no date is given", () => {
    expect(statusSubmissionBody("c1", interested())).toEqual({ candidateId: "c1", requirementId: "r1", answers: [] });
  });

  it("keeps only the filled pre-screening answers", () => {
    expect(statusSubmissionBody("c1", interested({ answers: { q1: "YES", q2: "  ", q3: "4" } }))?.answers).toEqual([
      { questionId: "q1", answer: "YES" },
      { questionId: "q3", answer: "4" },
    ]);
  });

  it("books a day-only interview when the time is empty, with the mode left null", () => {
    expect(statusSubmissionBody("c1", interested({ interviewDay: "2099-12-31" }))).toMatchObject({ interviewAt: "2099-12-31", interviewMode: null });
  });

  it("sends an India time as UTC, crossing the day boundary, with the mode", () => {
    // 01:30 in India on 1 Dec is 20:00 UTC on 30 Nov.
    expect(statusSubmissionBody("c1", interested({ interviewDay: "2099-12-01", interviewTime: "01:30", interviewMode: "PHONE" }))).toMatchObject({
      interviewAt: "2099-11-30T20:00:00.000Z",
      interviewMode: "PHONE",
    });
  });
});

describe("statusReviewRows and texts", () => {
  it("shows Status as not stated when not asked", () => {
    expect(statusReviewRows(EMPTY_STATUS_CHOICE)).toEqual([{ label: "Status", value: null }]);
  });

  it("shows Not interested with the channel and the reason", () => {
    expect(statusReviewRows(notInterested())).toEqual([
      { label: "Status", value: "Not interested (Call)" },
      { label: "Reason", value: "Happy where they are" },
    ]);
  });

  it("shows Interested with the requirement and the interview", () => {
    expect(statusReviewRows(interested({ interviewDay: "2099-12-01", interviewTime: "10:30" }))).toEqual([
      { label: "Status", value: "Interested (Call)" },
      { label: "Requirement", value: "Accountant · REQ-0001 · Deepa Textiles" },
      { label: "Interview", value: "1 Dec 2099, 10:30" },
    ]);
    expect(statusReviewRows(interested({ requirement: null, interviewDay: "2099-12-01" }))).toEqual([
      { label: "Status", value: "Interested (Call)" },
      { label: "Requirement", value: null },
      { label: "Interview", value: "1 Dec 2099, time not set" },
    ]);
  });

  it("says what happens next for each status", () => {
    expect(statusNextText(interested())).toMatch(/put forward for Accountant/);
    expect(statusNextText(notInterested())).toMatch(/Not interested/);
    expect(statusNextText(EMPTY_STATUS_CHOICE)).toMatch(/add them to a requirement/);
    expect(statusNextText(interested({ requirement: null }))).toMatch(/add them to a requirement/);
  });

  it("toasts the submission, the interview, Not interested or the plain add", () => {
    expect(statusDoneMessage("Deepa", interested(), SUBMISSION)).toBe("Deepa added to the pipeline for Accountant.");
    expect(statusDoneMessage("Deepa", interested({ interviewDay: "2099-12-01" }), SUBMISSION)).toBe("Deepa added for Accountant, interview scheduled.");
    expect(statusDoneMessage("Deepa", notInterested(), null)).toBe("Deepa added as Not interested.");
    expect(statusDoneMessage("Deepa", EMPTY_STATUS_CHOICE, null)).toBe("Deepa added.");
  });

  it("says the candidate is added when the status step fails", () => {
    expect(statusFailedMessage("Deepa", interested(), "No.")).toBe("Deepa is added, but not put forward: No. Fix it and press Try again, or open the candidate.");
    expect(statusFailedMessage("Deepa", notInterested(), "No.")).toMatch(/^Deepa is added, but saved without the status: No\./);
  });
});

describe("saveStatus", () => {
  const deps = () => ({ logContact: vi.fn().mockResolvedValue({}), createSubmission: vi.fn().mockResolvedValue(SUBMISSION) });

  it("does nothing when the status is not asked", async () => {
    const d = deps();
    expect(await saveStatus(d, "c1", EMPTY_STATUS_CHOICE)).toEqual({ ok: true, submission: null });
    expect(d.logContact).not.toHaveBeenCalled();
    expect(d.createSubmission).not.toHaveBeenCalled();
  });

  it("logs Not interested and creates no submission", async () => {
    const d = deps();
    expect(await saveStatus(d, "c1", notInterested())).toEqual({ ok: true, submission: null });
    expect(d.logContact).toHaveBeenCalledExactlyOnceWith({ id: "c1", channel: "CALL", outcome: "NOT_INTERESTED", note: "Happy where they are" });
    expect(d.createSubmission).not.toHaveBeenCalled();
  });

  it("logs Interested first, then creates the submission", async () => {
    const d = deps();
    const order: string[] = [];
    d.logContact.mockImplementation(async () => order.push("contact"));
    d.createSubmission.mockImplementation(async () => {
      order.push("submission");
      return SUBMISSION;
    });
    expect(await saveStatus(d, "c1", interested())).toEqual({ ok: true, submission: SUBMISSION });
    expect(order).toEqual(["contact", "submission"]);
    expect(d.logContact).toHaveBeenCalledWith({ id: "c1", channel: "CALL", outcome: "INTERESTED", note: null });
    expect(d.createSubmission).toHaveBeenCalledWith({ candidateId: "c1", requirementId: "r1", answers: [] });
  });

  it("stops with the API's sentence when the contact is refused, and nothing is logged", async () => {
    const d = deps();
    d.logContact.mockRejectedValue(new ApiError(409, ["This candidate is in the contact cool-down."]));
    expect(await saveStatus(d, "c1", interested())).toEqual({ ok: false, message: "This candidate is in the contact cool-down.", progress: { logged: null } });
    expect(d.createSubmission).not.toHaveBeenCalled();
  });

  it("reports the contact as logged when the submission is refused", async () => {
    const d = deps();
    d.createSubmission.mockRejectedValue(new ApiError(400, ["Answer the pre-screening question."]));
    expect(await saveStatus(d, "c1", interested())).toEqual({ ok: false, message: "Answer the pre-screening question.", progress: { logged: "INTERESTED" } });
  });

  it("does not log the same outcome again on Try again", async () => {
    const d = deps();
    expect(await saveStatus(d, "c1", interested(), { logged: "INTERESTED" })).toEqual({ ok: true, submission: SUBMISSION });
    expect(d.logContact).not.toHaveBeenCalled();
  });

  it("logs the new outcome when the status was switched after a failure", async () => {
    const d = deps();
    await saveStatus(d, "c1", notInterested(), { logged: "INTERESTED" });
    expect(d.logContact).toHaveBeenCalledWith(expect.objectContaining({ outcome: "NOT_INTERESTED" }));
  });

  it("gives a plain sentence for a network failure", async () => {
    const d = deps();
    d.createSubmission.mockRejectedValue(new TypeError("Failed to fetch"));
    const result = await saveStatus(d, "c1", interested());
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.message).toBeTruthy();
  });
});

describe("client's own submission fields in the wizard (T-2457)", () => {
  const FIELDS = [
    { id: "f1", label: "Notice served", type: "TEXT" as const, options: [], required: true },
    { id: "f2", label: "Years", type: "NUMBER" as const, options: [], required: false },
  ];
  const WITH_FIELDS: PickerOption = { ...REQ, requiredFields: [], clientFields: FIELDS };
  const asked = (clientAnswers: Record<string, string>) => interested({ requirement: WITH_FIELDS, clientAnswers });

  it("starts with no answers", () => {
    expect(EMPTY_STATUS_CHOICE.clientAnswers).toEqual({});
  });

  it("names a missing required field and a wrong answer under clientFields.<id>", () => {
    expect(statusProblems(asked({ f2: "ten" }), [])).toEqual({
      "clientFields.f1": 'Answer "Notice served".',
      "clientFields.f2": 'Enter a number for "Years".',
    });
    expect(statusProblems(asked({ f1: "Yes" }), [])).toEqual({});
  });

  it("asks nothing of a requirement whose client has no fields, nor for other statuses", () => {
    expect(statusProblems(interested({ requirement: { ...REQ, requiredFields: [] } }), [])).toEqual({});
    expect(statusProblems({ ...asked({}), status: "unset" }, [])).toEqual({});
  });

  it("sends the trimmed answers to this client's fields only", () => {
    expect(statusSubmissionBody("c1", asked({ f1: " Yes ", f2: "", gone: "x" }))?.clientFieldAnswers).toEqual({ f1: "Yes" });
    expect(statusSubmissionBody("c1", asked({}))?.clientFieldAnswers).toBeUndefined();
  });

  it("saveStatus sends the answers with the submission", async () => {
    const d = { logContact: vi.fn().mockResolvedValue({}), createSubmission: vi.fn().mockResolvedValue(SUBMISSION) };
    expect(await saveStatus(d, "c1", asked({ f1: "Yes", f2: "3" }))).toEqual({ ok: true, submission: SUBMISSION });
    expect(d.createSubmission.mock.calls[0]?.[0]).toMatchObject({ clientFieldAnswers: { f1: "Yes", f2: "3" } });
  });

  it("saveStatus stops before the submission when a required field is blank, keeping the logged contact", async () => {
    const d = { logContact: vi.fn().mockResolvedValue({}), createSubmission: vi.fn() };
    expect(await saveStatus(d, "c1", asked({ f1: "  " }))).toEqual({ ok: false, message: 'Answer "Notice served".', progress: { logged: "INTERESTED" } });
    expect(d.createSubmission).not.toHaveBeenCalled();
  });
});
