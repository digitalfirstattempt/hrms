import { describe, expect, it } from "vitest";
import { formatPercent, formatRate } from "./percent";

describe("formatPercent (T-2508)", () => {
  it.each([
    [33.3, "33.3%"],
    [66.666, "66.7%"],
    [50, "50%"],
    [100, "100%"],
    [0, "0%"],
    [-0.04, "0%"],
    [-12.5, "-12.5%"],
    [null, "—"],
  ])("%s reads %s", (value, text) => expect(formatPercent(value)).toBe(text));
});

describe("formatRate (T-2508)", () => {
  it.each([
    [833, "8.33%"],
    [6429, "64.29%"],
    [1050, "10.5%"],
    [1000, "10%"],
    [5, "0.05%"],
    [-5, "-0.05%"],
    [0, "0%"],
    [null, "—"],
  ])("%s basis points read %s", (value, text) => expect(formatRate(value)).toBe(text));
});
