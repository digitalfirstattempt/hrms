import { describe, expect, it } from "vitest";
import { ALL_JDS_FILE_NAME, experienceToMonths, formatExperienceMonths, jdFileName, linkedJob, noticeLabel, pinnedJobRows, requirementLabel, withSelected } from "./format";

describe("ALL_JDS_FILE_NAME", () => {
  it("is the zip name the API sends in its Content-Disposition, so both sides agree", () => {
    expect(ALL_JDS_FILE_NAME).toBe("Assigned-JDs.zip");
  });
});

describe("jdFileName", () => {
  it("keeps the title, drops characters a file name cannot hold, and adds -JD.txt", () => {
    expect(jdFileName("Sales executive")).toBe("Sales executive-JD.txt");
    expect(jdFileName('QA: "lead"\t?')).toBe("QA lead-JD.txt");
    expect(jdFileName("///")).toBe("Job description-JD.txt");
    expect(jdFileName("x".repeat(300))).toBe(`${"x".repeat(120)}-JD.txt`);
  });

  it("caps at 120 characters exactly and trims a space left at the cut", () => {
    expect(jdFileName("x".repeat(120))).toBe(`${"x".repeat(120)}-JD.txt`);
    expect(jdFileName(`${"x".repeat(119)} yz`)).toBe(`${"x".repeat(119)}-JD.txt`);
  });

  it("never splits an emoji at the cut, so the name stays well formed", () => {
    const straddling = jdFileName(`${"x".repeat(119)}😀tail`);
    expect(straddling).toBe(`${"x".repeat(119)}😀-JD.txt`);
    const dropped = jdFileName(`${"x".repeat(120)}😀tail`);
    expect(dropped).toBe(`${"x".repeat(120)}-JD.txt`);
    for (const name of [straddling, dropped]) {
      expect(name.isWellFormed()).toBe(true);
      expect(() => encodeURIComponent(name)).not.toThrow();
    }
  });

  it("turns control characters into spaces and falls back when nothing is left", () => {
    expect(jdFileName("a\u0000b\nc")).toBe("a b c-JD.txt");
    expect(jdFileName("\t\n  ")).toBe("Job description-JD.txt");
  });
});

describe("experienceToMonths", () => {
  it("adds years and months", () => {
    expect(experienceToMonths("2", "3")).toBe(27);
    expect(experienceToMonths("", "5")).toBe(5);
    expect(experienceToMonths("1", "")).toBe(12);
    expect(experienceToMonths("0", "0")).toBe(0);
  });

  it("is null when both are empty and undefined when it is not a number or too long", () => {
    expect(experienceToMonths("", " ")).toBeNull();
    expect(experienceToMonths("2.5", "")).toBeUndefined();
    expect(experienceToMonths("a", "")).toBeUndefined();
    expect(experienceToMonths("51", "")).toBeUndefined();
    expect(experienceToMonths("50", "")).toBe(600);
  });
});

describe("formatExperienceMonths", () => {
  it("reads like a person would say it", () => {
    expect(formatExperienceMonths(null)).toBeNull();
    expect(formatExperienceMonths(0)).toBe("Fresher");
    expect(formatExperienceMonths(1)).toBe("1 mo");
    expect(formatExperienceMonths(8)).toBe("8 mos");
    expect(formatExperienceMonths(12)).toBe("1 yr");
    expect(formatExperienceMonths(27)).toBe("2 yrs 3 mos");
  });
});

describe("noticeLabel", () => {
  it("names zero days as joining at once", () => {
    expect(noticeLabel(0)).toBe("Can join at once");
    expect(noticeLabel(30)).toBe("30 days");
  });
});

describe("requirementLabel", () => {
  it("is the title and the location, and the title alone without a location", () => {
    expect(requirementLabel({ title: "Sales executive", location: "Surat" })).toBe("Sales executive · Surat");
    expect(requirementLabel({ title: "Sales executive", location: null })).toBe("Sales executive");
    expect(requirementLabel({ title: "Sales executive", location: "" })).toBe("Sales executive");
  });
});

describe("withSelected", () => {
  const a = { id: "a", label: "A" };
  const b = { id: "b", label: "B" };

  it("puts a chosen item that this page of choices lacks first, so the select can still show it", () => {
    expect(withSelected([a], b)).toEqual([b, a]);
  });

  it("does not repeat a chosen item the choices already hold", () => {
    expect(withSelected([a, b], { id: "b", label: "B" })).toEqual([a, b]);
  });

  it("leaves the choices alone when nothing is chosen", () => {
    expect(withSelected([a, b], null)).toEqual([a, b]);
    expect(withSelected([], null)).toEqual([]);
  });
});

describe("linkedJob (T-2372)", () => {
  const a = { id: "a", title: "Cook" };
  const b = { id: "b", title: "Driver" };

  it("finds the job the link named", () => {
    expect(linkedJob([a, b], "b")).toBe(b);
  });

  it("is null without a job id", () => {
    expect(linkedJob([a, b], null)).toBeNull();
    expect(linkedJob([a, b], "")).toBeNull();
  });

  it("is null while the list is not loaded", () => {
    expect(linkedJob(undefined, "a")).toBeNull();
  });

  it("is null for a job that is not one of the vendor's open jobs", () => {
    expect(linkedJob([a, b], "zzz")).toBeNull();
    expect(linkedJob([], "a")).toBeNull();
  });
});

describe("pinnedJobRows (T-2375, spec R4)", () => {
  const job = { clientName: "Deepa Textiles", location: "Pune", salaryMinPaise: 2_500_000, salaryMaxPaise: 3_500_000, salaryBasis: "MONTHLY_CTC" as const };

  it("lists the client, the location and the salary range with its basis", () => {
    expect(pinnedJobRows(job)).toEqual([
      { label: "Client", value: "Deepa Textiles" },
      { label: "Location", value: "Pune" },
      { label: "Salary", value: "₹25,000 to ₹35,000 (Monthly CTC)" },
    ]);
  });

  it.each([null, "", "   "])("shows Confidential Client for a hidden client name (%j), never a blank", (clientName) => {
    expect(pinnedJobRows({ ...job, clientName })[0]).toEqual({ label: "Client", value: "Confidential Client" });
  });

  it("leaves a missing location and salary null (Not stated in the card)", () => {
    const rows = pinnedJobRows({ ...job, location: null, salaryMinPaise: null, salaryMaxPaise: null });
    expect(rows[1]).toEqual({ label: "Location", value: null });
    expect(rows[2]).toEqual({ label: "Salary", value: null });
    expect(pinnedJobRows({ ...job, location: "  " })[1]?.value).toBeNull();
  });
});
