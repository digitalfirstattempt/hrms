import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/safe-next-path";

const FALLBACK = "/dashboard";

describe("safeNextPath", () => {
  it("falls back when there is no value", () => {
    expect(safeNextPath(undefined)).toBe(FALLBACK);
    expect(safeNextPath("")).toBe(FALLBACK);
  });

  it("keeps a path on this site, with its query and hash", () => {
    expect(safeNextPath("/clients")).toBe("/clients");
    expect(safeNextPath("/candidates?page=2&q=Deepa")).toBe("/candidates?page=2&q=Deepa");
    expect(safeNextPath("/employees/abc#history")).toBe("/employees/abc#history");
  });

  it("refuses anything that is not a path", () => {
    expect(safeNextPath("https://evil.com")).toBe(FALLBACK);
    expect(safeNextPath("evil.com")).toBe(FALLBACK);
    expect(safeNextPath("javascript:alert(1)")).toBe(FALLBACK);
  });

  it("refuses protocol-relative and backslash tricks", () => {
    expect(safeNextPath("//evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/\\evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/\\/evil.com")).toBe(FALLBACK);
  });

  it("falls back instead of throwing on values the URL parser rejects", () => {
    expect(safeNextPath("//")).toBe(FALLBACK);
    expect(safeNextPath("/\\")).toBe(FALLBACK);
    expect(safeNextPath("//[")).toBe(FALLBACK);
    expect(safeNextPath("//%zz")).toBe(FALLBACK);
  });

  it("keeps an encoded backslash as plain text in the path", () => {
    expect(safeNextPath("/%5C")).toBe("/%5C");
  });

  it("refuses tab and newline tricks (browsers drop them)", () => {
    expect(safeNextPath("/\t/evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/\n/evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/\r/evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/\t\\evil.com")).toBe(FALLBACK);
  });

  it("keeps an encoded tab as plain text in the path", () => {
    expect(safeNextPath("/%09/evil.com")).toBe("/%09/evil.com");
  });

  it("refuses dot segments that collapse into a protocol-relative URL", () => {
    expect(safeNextPath("/.//evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/..//evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/a/..//evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/%2e//evil.com")).toBe(FALLBACK);
    expect(safeNextPath("/%2e%2e//evil.com")).toBe(FALLBACK);
  });

  it("never sends the user back to the login page", () => {
    expect(safeNextPath("/login")).toBe(FALLBACK);
    expect(safeNextPath("/login?next=/clients")).toBe(FALLBACK);
    expect(safeNextPath("/login/")).toBe(FALLBACK);
    expect(safeNextPath("/./login")).toBe(FALLBACK);
    expect(safeNextPath("/clients/../login")).toBe(FALLBACK);
  });
});
