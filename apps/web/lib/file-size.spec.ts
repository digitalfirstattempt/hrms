import { describe, expect, it } from "vitest";
import { formatFileSize } from "./file-size";

describe("formatFileSize", () => {
  it("shows kilobytes under a megabyte, at least 1 KB", () => {
    expect(formatFileSize(1)).toBe("1 KB");
    expect(formatFileSize(1536)).toBe("2 KB");
    expect(formatFileSize(1024 * 1024 - 1)).toBe("1024 KB");
  });

  it("shows megabytes with one decimal from a megabyte", () => {
    expect(formatFileSize(1024 * 1024)).toBe("1.0 MB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});
