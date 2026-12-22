import { describe, expect, it } from "vitest";
import { createInvoiceHref, invoiceHref } from "./invoice-links";

describe("createInvoiceHref", () => {
  it("opens the raise sheet with this placement named", () => {
    const href = createInvoiceHref({ submissionId: "s-1", candidate: { name: "Deepa Rao" } });
    const url = new URL(href, "http://x");
    expect(url.pathname).toBe("/invoices");
    expect(url.searchParams.get("new")).toBe("1");
    expect(url.searchParams.get("billSubmission")).toBe("s-1");
    expect(url.searchParams.get("billCandidate")).toBe("Deepa Rao");
  });
});

describe("invoiceHref (T-2464)", () => {
  it("opens one invoice's detail sheet on the invoices page", () => {
    const url = new URL(invoiceHref("inv-1"), "http://x");
    expect(url.pathname).toBe("/invoices");
    expect(url.searchParams.get("open")).toBe("inv-1");
    expect([...url.searchParams.keys()]).toEqual(["open"]);
  });
});
