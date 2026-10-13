import { describe, expect, it } from "vitest";
import { generatePassword, vendorCode } from "./format";

describe("vendorCode", () => {
  it("pads the number to four digits", () => {
    expect(vendorCode(1)).toBe("VEN-0001");
    expect(vendorCode(42)).toBe("VEN-0042");
  });

  it("keeps a longer number whole", () => {
    expect(vendorCode(12345)).toBe("VEN-12345");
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
