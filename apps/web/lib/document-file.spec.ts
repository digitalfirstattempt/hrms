import { describe, expect, it } from "vitest";
import { EMPLOYEE_DOCUMENT_MAX_BYTES } from "@fa/shared";
import { documentProblem } from "@/lib/document-file";

describe("documentProblem", () => {
  it("accepts a PDF, JPG, JPEG and PNG up to 2 MB, in any case", () => {
    for (const name of ["a.pdf", "a.JPG", "a.jpeg", "A.PNG"]) {
      expect(documentProblem({ name, size: 10 })).toBeNull();
    }
    expect(documentProblem({ name: "a.pdf", size: EMPLOYEE_DOCUMENT_MAX_BYTES })).toBeNull();
  });

  it("refuses other types, an empty file and a file over 2 MB", () => {
    expect(documentProblem({ name: "a.docx", size: 10 })).toBe("The document must be a PDF, JPG or PNG file.");
    expect(documentProblem({ name: "a.pdf.exe", size: 10 })).toBe("The document must be a PDF, JPG or PNG file.");
    expect(documentProblem({ name: "a.pdf", size: 0 })).toBe("The document is empty.");
    expect(documentProblem({ name: "a.pdf", size: EMPLOYEE_DOCUMENT_MAX_BYTES + 1 })).toBe("The document must be 2 MB or smaller.");
  });
});
