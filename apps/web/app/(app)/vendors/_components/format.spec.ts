import { describe, expect, it } from "vitest";
import { generatePassword } from "./format";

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
