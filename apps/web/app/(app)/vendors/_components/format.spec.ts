import { describe, expect, it } from "vitest";
import { agreementProblem, formatDays, formatPercent, formatReplacementDays, formatSourcingCapacity, generatePassword, nextPerformanceSort, owedHint, parseCities, parsePerformanceSort, PERFORMANCE_SORT_KEYS, PERFORMANCE_SORT_LABEL, recruiterFilter } from "./format";

describe("agreementProblem", () => {
  it("accepts a PDF up to 2 MB and says why anything else is refused", () => {
    expect(agreementProblem({ name: "Deepa agreement.PDF", size: 1000 })).toBeNull();
    expect(agreementProblem({ name: "a.pdf", size: 2 * 1024 * 1024 })).toBeNull();
    expect(agreementProblem({ name: "a.docx", size: 1000 })).toBe("The agreement must be a PDF file.");
    expect(agreementProblem({ name: "a.pdf", size: 0 })).toBe("The agreement file is empty.");
    expect(agreementProblem({ name: "a.pdf", size: 2 * 1024 * 1024 + 1 })).toBe("The agreement must be 2 MB or smaller.");
  });
});

describe("formatReplacementDays", () => {
  it("says days after joining and keeps null for not agreed", () => {
    expect(formatReplacementDays(90)).toBe("90 days after joining");
    expect(formatReplacementDays(1)).toBe("1 day after joining");
    expect(formatReplacementDays(0)).toBe("0 days after joining");
    expect(formatReplacementDays(null)).toBeNull();
  });
});

describe("formatPercent and formatDays", () => {
  it("show the API's numbers and a dash for none", () => {
    expect(formatPercent(14.3)).toBe("14.3%");
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(null)).toBe("—");
    expect(formatDays(3.5)).toBe("3.5 days");
    expect(formatDays(1)).toBe("1 day");
    expect(formatDays(0)).toBe("0 days");
    expect(formatDays(null)).toBe("—");
  });
});

describe("generatePassword", () => {
  it("is 12 characters from the readable alphabet, so it passes the API's 8-character minimum", () => {
    const password = generatePassword();
    expect(password).toHaveLength(12);
    expect(password).toMatch(/^[a-zA-Z2-9]+$/);
    expect(password).not.toMatch(/[0OIl1]/);
  });

  it("maps every byte to a character and differs between calls", () => {
    expect(generatePassword((bytes) => bytes.fill(0))).toBe("aaaaaaaaaaaa");
    expect(generatePassword()).not.toBe(generatePassword());
  });
});

describe("parsePerformanceSort", () => {
  it("reads a known column in either direction and falls back to the name for anything else", () => {
    expect(parsePerformanceSort("-supplied")).toBe("-supplied");
    expect(parsePerformanceSort("successPercent")).toBe("successPercent");
    expect(parsePerformanceSort("-name")).toBe("-name");
    expect(parsePerformanceSort(null)).toBe("name");
    expect(parsePerformanceSort("")).toBe("name");
    expect(parsePerformanceSort("-rate")).toBe("name");
    expect(parsePerformanceSort("--placed")).toBe("name");
    expect(parsePerformanceSort("code")).toBe("name");
  });
});

describe("nextPerformanceSort", () => {
  it("starts a number largest first and the name A to Z, and a second click flips it", () => {
    expect(nextPerformanceSort("name", "supplied")).toBe("-supplied");
    expect(nextPerformanceSort("-supplied", "supplied")).toBe("supplied");
    expect(nextPerformanceSort("supplied", "supplied")).toBe("-supplied");
    expect(nextPerformanceSort("-placed", "successPercent")).toBe("-successPercent");
    expect(nextPerformanceSort("-supplied", "name")).toBe("name");
    expect(nextPerformanceSort("name", "name")).toBe("-name");
    expect(nextPerformanceSort("-name", "name")).toBe("name");
  });
});

describe("formatSourcingCapacity and parseCities", () => {
  it("says candidates a month and keeps null for not stated", () => {
    expect(formatSourcingCapacity(null)).toBeNull();
    expect(formatSourcingCapacity(1)).toBe("1 candidate a month");
    expect(formatSourcingCapacity(40)).toBe("40 candidates a month");
  });

  it("turns typed cities into a clean list", () => {
    expect(parseCities(" Pune, mumbai ,, PUNE ,Navi  Mumbai")).toEqual(["Pune", "mumbai", "Navi Mumbai"]);
    expect(parseCities("")).toEqual([]);
  });
});

describe("recruiterFilter", () => {
  it("maps the URL value to the API filter (T-2081)", () => {
    expect(recruiterFilter(null)).toEqual({});
    expect(recruiterFilter("unmapped")).toEqual({ unmapped: true });
    expect(recruiterFilter("8f0c")).toEqual({ recruiterId: "8f0c" });
  });
});

describe("PERFORMANCE_SORT_LABEL (T-2120)", () => {
  it("names both directions of every sortable column, each a value the URL reads back", () => {
    const values = Object.keys(PERFORMANCE_SORT_LABEL);
    expect(values.sort()).toEqual(PERFORMANCE_SORT_KEYS.flatMap((k) => [k, `-${k}`]).sort());
    for (const value of values) expect(parsePerformanceSort(value)).toBe(value);
  });
});

describe("owedHint (T-2508)", () => {
  it("explains why Owed is less than the unpaid payouts while a claw-back is open", () => {
    expect(owedHint({ closingPaise: 5_000_000, openClawbackPaise: 1_900_000 })).toBe("₹69,000.00 unpaid payouts less ₹19,000.00 claw-back");
  });

  it("says nothing with no claw-back open", () => {
    expect(owedHint({ closingPaise: 5_000_000, openClawbackPaise: 0 })).toBeUndefined();
  });
});
