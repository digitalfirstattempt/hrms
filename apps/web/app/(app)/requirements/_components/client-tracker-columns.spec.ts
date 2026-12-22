import { POST_INTERVIEW_STATUSES, POST_INTERVIEW_STATUS_LABEL, STAGE_LABEL, type Role, type Stage } from "@fa/shared";
import { describe, expect, it } from "vitest";
import {
  canOpenClientTracker,
  clientFormText,
  clientTrackerHref,
  formTimestampText,
  latestInterviewText,
  trackerColumns as columnsOf,
  type ClientTrackerField,
  type ClientTrackerRow,
  type TrackerColumnOptions,
} from "./client-tracker-columns";

// The agency's own stage names (`useStageName`), one of them renamed, so the Stage column is shown to use them.
const stageName = (stage: Stage) => (stage === "INTERVIEW_SCHEDULED" ? "Interview booked" : STAGE_LABEL[stage]);
const ONE_CLIENT: TrackerColumnOptions = { clientChosen: true, stageName };
const ALL_CLIENTS: TrackerColumnOptions = { clientChosen: false, stageName };
const trackerColumns = (fields: readonly ClientTrackerField[], rows: readonly ClientTrackerRow[], options = ONE_CLIENT) =>
  columnsOf(fields, rows, options);

const FIXED_LABELS = [
  "Timestamp",
  "Client form",
  "Put forward",
  "Candidate name",
  "Contact number",
  "Mail ID",
  "Qualification",
  "Fresher / experience",
  "DOB",
  "Position for",
  "Aligned by",
  "Vendor",
  "Stage",
  "Outcome",
  "Latest interview",
];

const field = (id: string, label: string, type: ClientTrackerField["type"] = "TEXT"): ClientTrackerField => ({
  id,
  label,
  type,
  options: [],
  required: false,
  position: 0,
});

const row = (extra: Partial<ClientTrackerRow> = {}): ClientTrackerRow => ({
  id: "s1",
  stage: "INTERVIEW_SCHEDULED",
  status: null,
  postInterviewStatus: null,
  // 19:00 UTC is the next day in India.
  createdAt: "2026-12-01T19:00:00.000Z",
  clientFormFilled: false,
  clientFormFilledAt: null,
  candidate: {
    id: "c1",
    code: 7,
    name: "Deepa",
    phone: "9876543210",
    email: null,
    education: "B.Com",
    experienceMonths: 0,
    dateOfBirth: "2000-03-31",
  },
  requirement: { id: "r1", code: 12, title: "Telecaller", client: { id: "cl1", name: "Deepa Textiles" } },
  owner: { id: "u1", name: "Deepa Rao" },
  vendor: null,
  interviewAt: null,
  interviewTimeSet: true,
  interviewUpcoming: false,
  clientFieldAnswers: [],
  ...extra,
});

const cells = (fields: ClientTrackerField[], r: ClientTrackerRow, options = ONE_CLIENT) =>
  Object.fromEntries(trackerColumns(fields, [r], options).map((c) => [c.label, c.cell(r)]));

describe("trackerColumns (T-2465)", () => {
  it("has only the fixed columns when the client asks nothing", () => {
    expect(trackerColumns([], [row()]).map((c) => c.label)).toEqual(FIXED_LABELS);
    expect(trackerColumns([], []).map((c) => c.label)).toEqual(FIXED_LABELS);
  });

  it("fills the fixed cells from the row, India time for instants, nothing recorded as null", () => {
    const c = cells([], row());
    expect(c["Timestamp"]).toBeNull();
    expect(c["Client form"]).toBe("Not filled");
    expect(c["Put forward"]).toMatch(/2 Dec 2026/);
    expect(c["Candidate name"]).toBe("Deepa");
    expect(c["Contact number"]).toBe("9876543210");
    expect(c["Mail ID"]).toBeNull();
    expect(c["Fresher / experience"]).toBe("Fresher");
    expect(c["DOB"]).toBe("31 Mar 2000");
    expect(c["Position for"]).toBe("Telecaller (REQ-0012)");
    expect(c["Aligned by"]).toBe("Deepa Rao");
    expect(c["Vendor"]).toBeNull();
    expect(c["Latest interview"]).toBeNull();
    expect(c["Outcome"]).toBeNull();
    expect(c["Stage"]).toBe("Interview booked");
  });

  it("shows the vendor, the interview and experience in years", () => {
    const c = cells(
      [],
      row({
        vendor: { id: "v1", name: "Deepa Staffing" },
        interviewAt: "2026-12-20T04:30:00.000Z",
        interviewUpcoming: true,
        candidate: { ...row().candidate, experienceMonths: 30, dateOfBirth: null },
      }),
    );
    expect(c["Vendor"]).toBe("Deepa Staffing");
    expect(c["Latest interview"]).toMatch(/20 Dec 2026/);
    expect(c["Fresher / experience"]).toBe("2.5 yrs");
    expect(c["DOB"]).toBeNull();
  });

  it("adds one column per live field in form order and reads answers by field id", () => {
    const fields = [field("f1", "Reference by"), field("f2", "Joining date", "DATE")];
    const r = row({
      clientFieldAnswers: [
        { fieldId: "f2", label: "Old label", type: "DATE", value: "2027-01-05" },
        { fieldId: "f1", label: "Reference by", type: "TEXT", value: "Deepa" },
      ],
    });
    expect(trackerColumns(fields, [r]).map((c) => c.label)).toEqual([...FIXED_LABELS, "Reference by", "Joining date"]);
    const c = cells(fields, r);
    expect(c["Reference by"]).toBe("Deepa");
    expect(c["Joining date"]).toBe("5 Jan 2027");
  });

  it("leaves an unanswered field empty for a row with no answers", () => {
    expect(cells([field("f1", "Reference by")], row())["Reference by"]).toBeNull();
  });

  it("keeps an answer to a removed field as its own column, once, after the live ones", () => {
    const gone = { fieldId: "x", label: "Shift", type: "TEXT" as const, value: "Night" };
    const rows = [row({ clientFieldAnswers: [gone] }), row({ id: "s2", clientFieldAnswers: [gone] }), row({ id: "s3" })];
    const columns = trackerColumns([field("f1", "Reference by")], rows);
    expect(columns.map((c) => c.label)).toEqual([...FIXED_LABELS, "Reference by", "Shift (removed)"]);
    const removed = columns[columns.length - 1];
    expect(removed.cell(rows[0])).toBe("Night");
    expect(removed.cell(rows[2])).toBeNull();
    expect(new Set(columns.map((c) => c.key)).size).toBe(columns.length);
  });

  describe("with no client chosen (T-2492)", () => {
    it("adds the Client column before the job and no answer columns, even for stored answers", () => {
      const r = row({ clientFieldAnswers: [{ fieldId: "x", label: "Shift", type: "TEXT", value: "Night" }] });
      const columns = trackerColumns([field("f1", "Reference by")], [r], ALL_CLIENTS);
      const labels = columns.map((c) => c.label);
      expect(labels).toEqual([...FIXED_LABELS.slice(0, 9), "Client", ...FIXED_LABELS.slice(9)]);
      expect(cells([], r, ALL_CLIENTS)["Client"]).toBe("Deepa Textiles");
      expect(new Set(columns.map((c) => c.key)).size).toBe(columns.length);
    });

    it("has no Client column once a client is chosen", () => {
      expect(trackerColumns([], [row()]).map((c) => c.label)).not.toContain("Client");
    });
  });

  describe("client form timestamp and marker (T-2503)", () => {
    it("shows when the form was filled, in India time, apart from the put-forward time", () => {
      const c = cells([], row({ clientFormFilled: true, clientFormFilledAt: "2026-12-04T19:00:00.000Z" }));
      expect(c["Timestamp"]).toMatch(/^5 Dec 2026/);
      expect(c["Put forward"]).toMatch(/^2 Dec 2026/);
      expect(c["Client form"]).toBe("Filled");
    });

    it("says the time was not recorded for a form filled before it was kept, never the put-forward time", () => {
      expect(formTimestampText({ clientFormFilled: true, clientFormFilledAt: null })).toBe("Time not recorded");
      expect(clientFormText({ clientFormFilled: true })).toBe("Filled");
    });

    it("has no timestamp while the form is not filled", () => {
      expect(formTimestampText({ clientFormFilled: false, clientFormFilledAt: null })).toBeNull();
      expect(clientFormText({ clientFormFilled: false })).toBe("Not filled");
    });
  });

  it("sorts every column but the marker, the latest interview and the client's own fields (T-2503)", () => {
    const columns = trackerColumns([field("f1", "Reference by")], [], ONE_CLIENT);
    expect(columns.filter((c) => !c.sortKey).map((c) => c.label)).toEqual(["Client form", "Latest interview", "Reference by"]);
    const all = trackerColumns([], [], ALL_CLIENTS);
    expect(Object.fromEntries(all.filter((c) => c.sortKey).map((c) => [c.label, c.sortKey]))).toEqual({
      Timestamp: "clientFormFilledAt",
      "Put forward": "createdAt",
      "Candidate name": "name",
      "Contact number": "phone",
      "Mail ID": "email",
      Qualification: "qualification",
      "Fresher / experience": "experience",
      DOB: "dateOfBirth",
      Client: "client",
      "Position for": "position",
      "Aligned by": "owner",
      Vendor: "vendor",
      Stage: "stage",
      Outcome: "outcome",
    });
  });

  describe("Stage and Outcome (T-2492)", () => {
    it("names a Dropped row whose status is Not interested as Not interested", () => {
      const c = cells([], row({ stage: "DROPPED", status: "NOT_INTERESTED", postInterviewStatus: "REJECTED" }));
      expect(c["Stage"]).toBe("Not interested");
      expect(c["Outcome"]).toBe("Rejected");
    });

    it("names any other Dropped row by its stage", () => {
      expect(cells([], row({ stage: "DROPPED", status: null }))["Stage"]).toBe(STAGE_LABEL.DROPPED);
    });

    it("leaves out a Rejected outcome the candidate moved past (T-2507)", () => {
      expect(cells([], row({ stage: "JOINED", postInterviewStatus: "REJECTED" }))["Outcome"]).toBeNull();
    });
    it.each(POST_INTERVIEW_STATUSES)("reads the outcome %s from the shared labels", (status) => {
      expect(cells([], row({ postInterviewStatus: status }))["Outcome"]).toBe(POST_INTERVIEW_STATUS_LABEL[status]);
    });
  });

  describe("Latest interview (T-2492)", () => {
    it("says a past round is past and a round to come is upcoming, in India time", () => {
      // 19:00 UTC is the next day in India.
      expect(latestInterviewText({ interviewAt: "2026-12-01T19:00:00.000Z", interviewTimeSet: true, interviewUpcoming: false })).toMatch(/^2 Dec 2026.* · Past$/);
      expect(latestInterviewText({ interviewAt: "2026-12-20T04:30:00.000Z", interviewTimeSet: true, interviewUpcoming: true })).toMatch(/^20 Dec 2026.* · Upcoming$/);
      // Only the day is known: never "12:00 am" (T-2507).
      expect(latestInterviewText({ interviewAt: "2026-12-21T18:30:00.000Z", interviewTimeSet: false, interviewUpcoming: true })).toBe("Tue, 22 Dec, 2026 (time not set) · Upcoming");
    });

    it("is empty when no round was booked", () => {
      expect(latestInterviewText({ interviewAt: null, interviewTimeSet: true, interviewUpcoming: false })).toBeNull();
    });
  });

  describe("clientTrackerHref (T-2492)", () => {
    it("opens the tracker filtered to the client and its job", () => {
      const href = clientTrackerHref("cl1", "r1");
      const url = new URL(href, "http://x");
      expect(url.pathname).toBe("/requirements/client-tracker");
      expect(url.searchParams.get("client")).toBe("cl1");
      expect(url.searchParams.get("requirement")).toBe("r1");
      expect(href).toBe("/requirements/client-tracker?client=cl1&requirement=r1");
    });

    it("encodes what it carries", () => {
      expect(new URL(clientTrackerHref("a b", "c&d"), "http://x").searchParams.get("requirement")).toBe("c&d");
    });
  });

  describe("canOpenClientTracker (T-2492)", () => {
    it.each<[Role, boolean]>([
      ["BOSS", true],
      ["MANAGER", true],
      ["TL", true],
      ["RECRUITER", true],
      ["ACCOUNTS", false],
    ])("%s may open the tracker: %s", (role, may) => {
      expect(canOpenClientTracker(role)).toBe(may);
    });
  });
});
