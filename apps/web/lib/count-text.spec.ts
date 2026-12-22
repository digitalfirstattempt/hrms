import { describe, expect, it } from "vitest";
import { countText } from "./count-text";

describe("countText", () => {
  it("adds an s for every number but one", () => {
    expect(countText(0, "application")).toBe("0 applications");
    expect(countText(1, "application")).toBe("1 application");
    expect(countText(2, "interview")).toBe("2 interviews");
  });
});
