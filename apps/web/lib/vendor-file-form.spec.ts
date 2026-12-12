import { describe, expect, it } from "vitest";
import { vendorFileForm } from "./vendor-file-form";

describe("vendorFileForm", () => {
  const file = new File(["%PDF-1.4"], "gst.pdf", { type: "application/pdf" });

  it("sends every field and the file", () => {
    const form = vendorFileForm({ file, kind: "GST_CERTIFICATE", title: "GST 2026", note: "From Deepa", expiresOn: "2027-03-31" });
    expect(form.get("kind")).toBe("GST_CERTIFICATE");
    expect(form.get("title")).toBe("GST 2026");
    expect(form.get("note")).toBe("From Deepa");
    expect(form.get("expiresOn")).toBe("2027-03-31");
    expect((form.get("file") as File).name).toBe("gst.pdf");
  });

  it("leaves out an empty note and expiry day", () => {
    const form = vendorFileForm({ file, kind: "OTHER", title: "Letter", note: "", expiresOn: "" });
    expect(form.has("note")).toBe(false);
    expect(form.has("expiresOn")).toBe(false);
  });
});
