import { describe, expect, it, vi } from "vitest";

vi.mock("./queries", () => ({}));
vi.mock("@/lib/vendor-session", () => ({}));
vi.mock("@/components/shell/reminder-popup", () => ({}));
vi.mock("@/lib/api/errors", () => ({}));

import { portalReminderHref } from "./vendor-reminder-popup";

describe("portalReminderHref (D-22343, T-2372)", () => {
  it("opens a joining on My submissions", () => {
    expect(portalReminderHref("VENDOR_CANDIDATE_JOINED")).toBe("/vendor/submissions");
  });

  it("opens a payout notice on Payouts", () => {
    expect(portalReminderHref("VENDOR_PORTAL_PAYOUT_DUE")).toBe("/vendor/payouts");
    expect(portalReminderHref("VENDOR_PORTAL_PAYOUT_PAID")).toBe("/vendor/payouts");
  });
});
