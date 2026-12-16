import { describe, expect, it } from "vitest";
import { CANDIDATE_PANEL_KEYS, candidatePanelCount, searchFormChanges, type CandidatePanelFilters } from "./list-filters";

const NONE: CandidatePanelFilters = {
  location: "",
  notice: undefined,
  ownerId: undefined,
  status: undefined,
  clientId: undefined,
  vendorId: undefined,
  source: undefined,
  gender: undefined,
  minAge: undefined,
  maxAge: undefined,
  createdFrom: undefined,
  createdTo: undefined,
  customField: undefined,
};

function form(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

describe("candidatePanelCount custom-field sort", () => {
  it("counts a custom-field sort chosen in the panel", () => {
    expect(candidatePanelCount({ ...NONE, sortField: "f1" })).toBe(1);
  });
  it("puts sort and dir among the keys Clear all removes", () => {
    expect(CANDIDATE_PANEL_KEYS).toEqual(expect.arrayContaining(["sort", "dir"]));
  });
});

describe("candidatePanelCount", () => {
  it("is 0 with every panel filter at its default", () => {
    expect(candidatePanelCount(NONE)).toBe(0);
  });

  it("counts each set filter once", () => {
    expect(
      candidatePanelCount({
        ...NONE,
        location: "Pune",
        notice: 30,
        ownerId: "u1",
        status: "SHORTLISTED",
        clientId: "c1",
        vendorId: "v1",
        source: "REFERRAL",
        gender: "FEMALE",
        customField: "f1",
      }),
    ).toBe(9);
  });

  it("counts a notice of 0 days (can join at once)", () => {
    expect(candidatePanelCount({ ...NONE, notice: 0 })).toBe(1);
  });

  it("counts an age range once, with one or both ends, and an age of 0", () => {
    expect(candidatePanelCount({ ...NONE, minAge: 25, maxAge: 40 })).toBe(1);
    expect(candidatePanelCount({ ...NONE, maxAge: 40 })).toBe(1);
    expect(candidatePanelCount({ ...NONE, minAge: 0 })).toBe(1);
  });

  it("counts an added-date range once, with one or both ends", () => {
    expect(candidatePanelCount({ ...NONE, createdFrom: "2026-11-01", createdTo: "2026-11-30" })).toBe(1);
    expect(candidatePanelCount({ ...NONE, createdTo: "2026-11-30" })).toBe(1);
  });

  it("all filters together make 11", () => {
    expect(
      candidatePanelCount({
        location: "Pune",
        notice: 0,
        ownerId: "u1",
        status: "SHORTLISTED",
        clientId: "c1",
        vendorId: "v1",
        source: "REFERRAL",
        gender: "FEMALE",
        minAge: 20,
        maxAge: 30,
        createdFrom: "2026-11-01",
        createdTo: undefined,
        customField: "f1",
      }),
    ).toBe(11);
  });
});

describe("CANDIDATE_PANEL_KEYS", () => {
  it("never clears the search, stage or open candidate (they sit outside the panel)", () => {
    for (const key of ["q", "stage", "candidate", "page"]) expect(CANDIDATE_PANEL_KEYS).not.toContain(key);
  });

  it("clears both ends of each range and the custom field value", () => {
    for (const key of ["ageFrom", "ageTo", "createdFrom", "createdTo", "field", "fieldValue"]) expect(CANDIDATE_PANEL_KEYS).toContain(key);
  });
});

describe("searchFormChanges", () => {
  it("sets a changed search, trimmed, and goes back to page 1", () => {
    expect(searchFormChanges(form({ q: "  Deepa " }), new URLSearchParams("page=3"))).toEqual({ q: "Deepa", page: null });
  });

  it("leaves the panel's keys alone while the panel is closed (boxes not in the form)", () => {
    const current = new URLSearchParams("q=old&location=Pune&ageFrom=25&createdTo=2026-11-30");
    expect(searchFormChanges(form({ q: "new" }), current)).toEqual({ q: "new", page: null });
  });

  it("returns null when nothing changed, so the page stays", () => {
    const current = new URLSearchParams("q=Deepa&location=Pune&page=4");
    expect(searchFormChanges(form({ q: "Deepa", location: "Pune", ageFrom: "", ageTo: "", createdFrom: "", createdTo: "" }), current)).toBeNull();
  });

  it("removes a cleared box with an empty value", () => {
    expect(searchFormChanges(form({ q: "", location: "  " }), new URLSearchParams("location=Pune"))).toEqual({ location: "", page: null });
  });

  it("sends every changed panel box at once", () => {
    const changes = searchFormChanges(form({ q: "", location: "Delhi", ageFrom: "21", ageTo: "35", createdFrom: "2026-11-01", createdTo: "2026-11-27" }), new URLSearchParams());
    expect(changes).toEqual({ location: "Delhi", ageFrom: "21", ageTo: "35", createdFrom: "2026-11-01", createdTo: "2026-11-27", page: null });
  });

  it("ignores form fields that are not typed boxes", () => {
    expect(searchFormChanges(form({ stage: "JOINED", owner: "u1" }), new URLSearchParams())).toBeNull();
  });
});

describe("qualification and industry boxes (T-2467)", () => {
  it("counts each once and not when empty", () => {
    expect(candidatePanelCount({ ...NONE, qualification: "B.Com" })).toBe(1);
    expect(candidatePanelCount({ ...NONE, qualification: "B.Com", industry: "Banking" })).toBe(2);
    expect(candidatePanelCount({ ...NONE, qualification: "", industry: "" })).toBe(0);
  });

  it("clears them with Clear all", () => {
    for (const key of ["qualification", "industry"]) expect(CANDIDATE_PANEL_KEYS).toContain(key);
  });

  it("sends a changed qualification or industry, trimmed, and removes a cleared one", () => {
    expect(searchFormChanges(form({ qualification: " B.Com ", industry: "Banking" }), new URLSearchParams())).toEqual({ qualification: "B.Com", industry: "Banking", page: null });
    expect(searchFormChanges(form({ industry: "" }), new URLSearchParams("industry=Banking"))).toEqual({ industry: "", page: null });
  });
});
