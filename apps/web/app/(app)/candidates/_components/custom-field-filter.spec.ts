import { describe, expect, it, vi } from "vitest";
import type { CandidateField } from "@/lib/candidate-fields";

vi.mock("@/lib/api/client", () => ({ api: { GET: vi.fn() } }));

import { customFieldQuery } from "./custom-field-filter";

const fields = [{ id: "a" }, { id: "b" }] as CandidateField[];
const query = (text: string) => customFieldQuery(fields, new URLSearchParams(text));

describe("customFieldQuery (T-986, T-2426)", () => {
  it("reads the filter and the sort of live fields", () => {
    expect(query("field=a&fieldValue=x&sort=b&dir=desc")).toEqual({ customField: "a", customValue: "x", sortField: "b", sortDir: "desc" });
  });

  it("sorts ascending by default and drops fields that are not live", () => {
    expect(query("field=gone&fieldValue=x&sort=b")).toEqual({ sortField: "b", sortDir: "asc" });
    expect(query("sort=gone&dir=desc")).toEqual({ sortField: undefined, sortDir: undefined });
  });
});
