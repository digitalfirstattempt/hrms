import { describe, expect, it, vi } from "vitest";
import { totalQuery } from "./interviews";

// The API client needs NEXT_PUBLIC_API_URL at import; nothing here calls it.
vi.mock("@/lib/api/client", () => ({ api: {} }));

describe("totalQuery", () => {
  it("asks for one row of page 1, so a count never reads a list", () => {
    expect(totalQuery({ when: "TODAY" })).toEqual({ when: "TODAY", page: 1, pageSize: 1 });
    expect(totalQuery({})).toEqual({ page: 1, pageSize: 1 });
  });

  it("keeps every filter of the count", () => {
    expect(totalQuery({ result: "PENDING", q: "deepa", outcome: "SELECTED" })).toEqual({ result: "PENDING", q: "deepa", outcome: "SELECTED", page: 1, pageSize: 1 });
    expect(totalQuery({ status: "NO_SHOW" })).toEqual({ status: "NO_SHOW", page: 1, pageSize: 1 });
  });
});
