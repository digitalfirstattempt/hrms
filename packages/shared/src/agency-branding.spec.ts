import { describe, expect, it } from "vitest";
import {
  AGENCY_BRANDING_READ_ROLES,
  AGENCY_BRANDING_WRITE_ROLES,
  ACCENT_COLOR_PATTERN,
  NOTIFICATION_TEMPLATE_DEFAULTS,
  NOTIFICATION_TEMPLATE_KEYS,
  TEMPLATE_PLACEHOLDERS_OF,
  TEMPLATE_SAMPLE_VALUES,
  canEditAgencyBranding,
  canReadAgencyBranding,
  renderTemplate,
} from "./agency-branding.js";
import { ROLES } from "./roles.js";
import { unknownPlaceholders } from "./offer-letters.js";

describe("agency branding", () => {
  it("lets the Owner and Accounts read and only the Owner write", () => {
    for (const role of ROLES) {
      expect(canReadAgencyBranding(role)).toBe((AGENCY_BRANDING_READ_ROLES as readonly string[]).includes(role));
      expect(canEditAgencyBranding(role)).toBe((AGENCY_BRANDING_WRITE_ROLES as readonly string[]).includes(role));
    }
    expect(canEditAgencyBranding("ACCOUNTS")).toBe(false);
  });

  it("accepts #RRGGBB only", () => {
    expect(ACCENT_COLOR_PATTERN.test("#1F4E79")).toBe(true);
    expect(ACCENT_COLOR_PATTERN.test("1F4E79")).toBe(false);
    expect(ACCENT_COLOR_PATTERN.test("#1F4E7")).toBe(false);
  });

  it("ships defaults that use only their own placeholders", () => {
    for (const key of NOTIFICATION_TEMPLATE_KEYS) {
      const { subject, body } = NOTIFICATION_TEMPLATE_DEFAULTS[key];
      expect(unknownPlaceholders(`${subject}\n${body}`, TEMPLATE_PLACEHOLDERS_OF[key])).toEqual([]);
    }
  });

  it("fills every placeholder of a default with a sample", () => {
    for (const key of NOTIFICATION_TEMPLATE_KEYS) {
      const out = renderTemplate(NOTIFICATION_TEMPLATE_DEFAULTS[key].body, TEMPLATE_SAMPLE_VALUES);
      expect(out).not.toContain("{{");
    }
  });

  it("leaves an unknown name as written", () => {
    expect(renderTemplate("Hi {{nobody}} {{ agencyName }}", { agencyName: "A" })).toBe("Hi {{nobody}} A");
  });
});
