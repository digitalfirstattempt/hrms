import { describe, expect, it } from "vitest";
import { STICKY_ACTION } from "./sticky-action";

describe("STICKY_ACTION", () => {
  it("pins the cell to the right edge with a solid background", () => {
    expect(STICKY_ACTION).toContain("sticky right-0");
    expect(STICKY_ACTION).toContain("bg-card");
  });
});
