import { describe, expect, it } from "vitest";
import { formatDays, formatPercent, generatePassword } from "./format";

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
