// @vitest-environment jsdom
import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { saveOnEnter } from "./inline-enter";

const press = (key: string, target: EventTarget, isComposing = false) => {
  const preventDefault = vi.fn();
  const event = { key, target, nativeEvent: { isComposing }, preventDefault } as unknown as KeyboardEvent<HTMLElement>;
  return { event, preventDefault };
};

describe("saveOnEnter (T-2456a)", () => {
  it("Enter in an input stops the outer submit and saves", () => {
    const save = vi.fn();
    const { event, preventDefault } = press("Enter", document.createElement("input"));
    saveOnEnter(save)(event);
    expect(preventDefault).toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("Enter while busy stops the outer submit but does not save again", () => {
    const save = vi.fn();
    const { event, preventDefault } = press("Enter", document.createElement("input"));
    saveOnEnter(save, true)(event);
    expect(preventDefault).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("leaves other keys, a textarea, a button and IME composition alone", () => {
    const save = vi.fn();
    for (const [key, target, composing] of [
      ["a", document.createElement("input"), false],
      ["Enter", document.createElement("textarea"), false],
      ["Enter", document.createElement("button"), false],
      ["Enter", document.createElement("input"), true],
    ] as const) {
      const { event, preventDefault } = press(key, target, composing);
      saveOnEnter(save)(event);
      expect(preventDefault).not.toHaveBeenCalled();
    }
    expect(save).not.toHaveBeenCalled();
  });
});
