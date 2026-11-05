import { describe, expect, it } from "vitest";
import { optionsFromText } from "./candidate-field-options";

describe("optionsFromText", () => {
  it("takes one option per line and drops blanks", () => {
    expect(optionsFromText(" Day \n\nNight\n  \n")).toEqual(["Day", "Night"]);
    expect(optionsFromText("")).toEqual([]);
  });
});
