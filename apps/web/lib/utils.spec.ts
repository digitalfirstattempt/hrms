import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("joins class names, drops falsy ones and lets the later Tailwind class win", () => {
    expect(cn("p-2", false, "p-4", "text-sm")).toBe("p-4 text-sm");
  });
});
