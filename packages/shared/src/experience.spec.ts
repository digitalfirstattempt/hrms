import { expect, it } from "vitest";
import { formatExperience } from "./experience.js";

it.each([
  [null, null],
  [0, "Fresher"],
  [1, "1 mo"],
  [11, "11 mos"],
  [12, "1 yr"],
  [30, "2.5 yrs"],
])("formats %j months as %j", (months, text) => {
  expect(formatExperience(months)).toBe(text);
});
