import { describe, expect, it } from "vitest";
import { securityHeaders } from "@/lib/security-headers";

const value = (production: boolean, key: string) =>
  securityHeaders(production).find((h) => h.key === key)?.value;

describe("securityHeaders", () => {
  it("sends the basic headers in every environment", () => {
    for (const production of [true, false]) {
      expect(value(production, "X-Content-Type-Options")).toBe("nosniff");
      expect(value(production, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(value(production, "Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
    }
  });

  it("denies framing in production", () => {
    expect(value(true, "X-Frame-Options")).toBe("DENY");
    const csp = value(true, "Content-Security-Policy");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("leaves framing open in development so the preview pane can embed the dev server", () => {
    expect(value(false, "X-Frame-Options")).toBeUndefined();
    expect(value(false, "Content-Security-Policy")).toBeUndefined();
  });

  it("has no duplicate header names", () => {
    const keys = securityHeaders(true).map((h) => h.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
