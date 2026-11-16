import { describe, expect, it } from "vitest";
import { tileStyle } from "./tile-style";

describe("tileStyle", () => {
  it("tints a tile that waits for action only while it is above 0", () => {
    expect(tileStyle({ key: "invoicesOverdue", value: 100 })).toMatchObject({ tone: "danger", highlight: true });
    expect(tileStyle({ key: "invoicesOverdue", value: 0 }).highlight).toBe(false);
    expect(tileStyle({ key: "openRequirements", value: 9 }).highlight).toBe(false);
  });

  it("gives an unknown key a plain tile", () => {
    expect(tileStyle({ key: "somethingNew", value: 3 })).toMatchObject({ tone: "primary", highlight: false });
  });
});
