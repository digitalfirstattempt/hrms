import { describe, expect, it } from "vitest";
import { RESUME_ACCEPT, RESUME_MAX_BYTES, resumeProblem } from "./resume-file";

describe("resumeProblem", () => {
  it("accepts a PDF, DOC or DOCX within the limit, whatever the case", () => {
    expect(resumeProblem({ name: "Deepa.pdf", size: 100 })).toBeNull();
    expect(resumeProblem({ name: "Deepa.DOC", size: 100 })).toBeNull();
    expect(resumeProblem({ name: "Deepa.docx", size: RESUME_MAX_BYTES })).toBeNull();
  });

  it("refuses another file type", () => {
    expect(resumeProblem({ name: "Deepa.png", size: 100 })).toBe("The resume must be a PDF, DOC or DOCX file.");
  });

  it("refuses an empty file", () => {
    expect(resumeProblem({ name: "Deepa.pdf", size: 0 })).toBe("The resume file is empty.");
  });

  it("refuses a file over 2 MB", () => {
    expect(resumeProblem({ name: "Deepa.pdf", size: RESUME_MAX_BYTES + 1 })).toBe("The resume must be 2 MB or smaller.");
  });

  it("lists the accepted extensions for the file input", () => {
    expect(RESUME_ACCEPT).toContain(".pdf");
  });
});
