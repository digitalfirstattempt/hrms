import { describe, expect, it } from "vitest";
import { CLIENT_TRACKER_COLUMN_LABEL, clientTrackerAnswerColumns, clientTrackerColumns, clientTrackerExportFileName, interviewTenseLabel } from "./client-tracker.js";

describe("clientTrackerColumns (T-2512)", () => {
  it("has Client, before the position, only with no client chosen", () => {
    const all = clientTrackerColumns(false);
    expect(all).toEqual(Object.keys(CLIENT_TRACKER_COLUMN_LABEL));
    expect(all.indexOf("client")).toBe(all.indexOf("position") - 1);
    expect(clientTrackerColumns(true)).toEqual(all.filter((key) => key !== "client"));
  });
});

describe("clientTrackerAnswerColumns (T-2512)", () => {
  const answer = (fieldId: string, label: string) => ({ fieldId, label });

  it("is empty with no field and no answer", () => {
    expect(clientTrackerAnswerColumns([], [])).toEqual([]);
    expect(clientTrackerAnswerColumns([], [{ clientFieldAnswers: [] }])).toEqual([]);
  });

  it("lists the live fields in order by their label now, then each removed one once", () => {
    const rows = [{ clientFieldAnswers: [answer("gone", "Shift"), answer("b", "Old name")] }, { clientFieldAnswers: [answer("gone", "Shift time")] }];
    expect(
      clientTrackerAnswerColumns(
        [
          { id: "b", label: "Reference by" },
          { id: "a", label: "Area" },
        ],
        rows,
      ),
    ).toEqual([answer("b", "Reference by"), answer("a", "Area"), answer("gone", "Shift (removed)")]);
  });
});

it("names the export file and the interview's tense", () => {
  expect(clientTrackerExportFileName("2026-12-23")).toBe("client-tracker-2026-12-23.csv");
  expect([interviewTenseLabel(true), interviewTenseLabel(false)]).toEqual(["Upcoming", "Past"]);
});
