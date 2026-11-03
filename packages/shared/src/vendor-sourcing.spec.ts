import { describe, expect, it } from "vitest";
import { cleanCityList, VENDOR_SPECIALTIES, VENDOR_SPECIALTY_LABEL } from "./vendor-sourcing.js";

describe("vendor sourcing", () => {
  it("lists the four specialties, each with a label", () => {
    expect(VENDOR_SPECIALTIES).toEqual(["BFSI", "BPO", "IT", "SALES"]);
    for (const s of VENDOR_SPECIALTIES) expect(VENDOR_SPECIALTY_LABEL[s]).not.toBe("");
  });

  it("cleans a city list: trims, collapses spaces, drops blanks and repeats without case", () => {
    expect(cleanCityList([" Pune ", "pune", "", "  ", "Navi  Mumbai", "PUNE"])).toEqual(["Pune", "Navi Mumbai"]);
  });
});
