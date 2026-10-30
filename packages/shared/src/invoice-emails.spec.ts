import { describe, expect, it } from "vitest";
import {
  INVOICE_EMAIL_KINDS,
  INVOICE_EMAIL_KIND_LABEL,
  INVOICE_EMAIL_STATUSES,
  INVOICE_EMAIL_STATUS_LABEL,
} from "./invoice-emails.js";

describe("invoice email lists", () => {
  it("names every kind and status", () => {
    expect([...INVOICE_EMAIL_KINDS]).toEqual(["INVOICE", "REMINDER"]);
    expect([...INVOICE_EMAIL_STATUSES]).toEqual(["SENT", "FAILED"]);
  });

  it("labels every kind and status", () => {
    expect(Object.keys(INVOICE_EMAIL_KIND_LABEL).sort()).toEqual([...INVOICE_EMAIL_KINDS].sort());
    expect(Object.keys(INVOICE_EMAIL_STATUS_LABEL).sort()).toEqual([...INVOICE_EMAIL_STATUSES].sort());
  });
});
