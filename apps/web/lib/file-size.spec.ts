import { describe, expect, it } from "vitest";
import { formatFileSize, formatStorage } from "./file-size";

describe("formatFileSize", () => {
  it("shows KB up to one megabyte and MB with one decimal after", () => {
    expect(formatFileSize(1)).toBe("1 KB");
    expect(formatFileSize(1536)).toBe("2 KB");
    expect(formatFileSize(1024 * 1024 - 1)).toBe("1024 KB");
    expect(formatFileSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});

describe("formatStorage", () => {
  it("reads a plan cap as a round figure", () => {
    expect(formatStorage(1024)).toBe("1 KB");
    expect(formatStorage(250 * 1024 * 1024)).toBe("250 MB");
    expect(formatStorage(1024 * 1024 * 1024)).toBe("1 GB");
    expect(formatStorage(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB");
  });
});
