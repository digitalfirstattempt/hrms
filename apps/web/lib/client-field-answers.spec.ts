import { describe, expect, it } from "vitest";
import { clientFieldErrors } from "./client-field-answers";

const field = (id: string, required: boolean) => ({ id, label: id, type: "TEXT" as const, required, options: [] });

describe("clientFieldErrors with an interview booked (T-2519)", () => {
  const optional = [field("a", false), field("b", false)];

  it("asks for one answer when every question is optional and none is answered", () => {
    expect(clientFieldErrors(optional, { b: " " }, true)).toEqual({ a: "Answer at least one question to book the interview." });
  });

  it("asks nothing more without a booking, with one answer, or when the client asks nothing", () => {
    expect(clientFieldErrors(optional, {})).toEqual({});
    expect(clientFieldErrors(optional, { b: "x" }, true)).toEqual({});
    expect(clientFieldErrors([], {}, true)).toEqual({});
  });

  it("names a required question once, in its own words", () => {
    expect(clientFieldErrors([field("a", false), field("b", true)], {}, true)).toEqual({ b: 'Answer "b".' });
  });
});
