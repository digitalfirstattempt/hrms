import { describe, expect, it } from "vitest";
import { trackerColumns, type ClientTrackerField, type ClientTrackerRow } from "./client-tracker-columns";

const FIXED_LABELS = [
  "Timestamp",
  "Candidate name",
  "Contact number",
  "Mail ID",
  "Qualification",
  "Fresher / experience",
  "DOB",
  "Position for",
  "Aligned by",
  "Vendor",
  "Interview date",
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
  // 19:00 UTC is the next day in India.
  createdAt: "2026-12-01T19:00:00.000Z",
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
  requirement: { id: "r1", code: 12, title: "Telecaller" },
  owner: { id: "u1", name: "Deepa Rao" },
  vendor: null,
  interviewAt: null,
  clientFieldAnswers: [],
  ...extra,
});

const cells = (fields: ClientTrackerField[], r: ClientTrackerRow) => Object.fromEntries(trackerColumns(fields, [r]).map((c) => [c.label, c.cell(r)]));

describe("trackerColumns (T-2465)", () => {
  it("has only the fixed columns when the client asks nothing", () => {
    expect(trackerColumns([], [row()]).map((c) => c.label)).toEqual(FIXED_LABELS);
    expect(trackerColumns([], []).map((c) => c.label)).toEqual(FIXED_LABELS);
  });

  it("fills the fixed cells from the row, India time for instants, nothing recorded as null", () => {
    const c = cells([], row());
    expect(c["Timestamp"]).toMatch(/2 Dec 2026/);
    expect(c["Candidate name"]).toBe("Deepa");
    expect(c["Contact number"]).toBe("9876543210");
    expect(c["Mail ID"]).toBeNull();
    expect(c["Fresher / experience"]).toBe("Fresher");
    expect(c["DOB"]).toBe("31 Mar 2000");
    expect(c["Position for"]).toBe("Telecaller (REQ-0012)");
    expect(c["Aligned by"]).toBe("Deepa Rao");
    expect(c["Vendor"]).toBeNull();
    expect(c["Interview date"]).toBeNull();
  });

  it("shows the vendor, the interview and experience in years", () => {
    const c = cells(
      [],
      row({
        vendor: { id: "v1", name: "Deepa Staffing" },
        interviewAt: "2026-12-20T04:30:00.000Z",
        candidate: { ...row().candidate, experienceMonths: 30, dateOfBirth: null },
      }),
    );
    expect(c["Vendor"]).toBe("Deepa Staffing");
    expect(c["Interview date"]).toMatch(/20 Dec 2026/);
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
});
