import { describe, expect, it } from "vitest";
import { slaClockOfKey } from "./sla.js";

describe("slaClockOfKey", () => {
  it("reads the clock from a notice key", () => {
    expect(slaClockOfKey("2:JOINING:abc:2026-11-03T00:00:00.000Z")).toBe("JOINING");
    expect(slaClockOfKey("1:FEEDBACK:abc:x")).toBe("FEEDBACK");
  });

  it("gives null for no key or an unknown clock", () => {
    expect(slaClockOfKey(null)).toBeNull();
    expect(slaClockOfKey("1:NOPE:abc:x")).toBeNull();
    expect(slaClockOfKey("garbage")).toBeNull();
  });
});
