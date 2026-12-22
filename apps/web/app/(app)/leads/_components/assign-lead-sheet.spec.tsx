// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Lead } from "./queries";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./queries", () => ({ useAssignLeads: () => ({ mutate: vi.fn(), isPending: false, error: null }) }));
vi.mock("@/components/patterns/requirement-picker", () => ({ RequirementPicker: () => null }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => () => "Interested" }));

import { AssignLeadSheet } from "./assign-lead-sheet";

const lead = (id: string, candidate: Lead["candidate"] = null) => ({ id, name: `Deepa ${id}`, phone: "9876543210", candidate }) as Lead;
const hint = (leads: Lead[]) => {
  render(<AssignLeadSheet leads={leads} onOpenChange={vi.fn()} />);
  return screen.getByRole("dialog").textContent ?? "";
};

beforeEach(installDomPolyfills);
afterEach(cleanup);

describe("Assign to requirement hint (T-2488a)", () => {
  it("says an open lead may join a candidate already on file, who keeps their owner", () => {
    const text = hint([lead("a")]);
    expect(text).toContain("Deepa a becomes a candidate you own");
    expect(text).toContain("the lead joins that record, which keeps its owner");
  });

  it("says the same for several leads", () => {
    expect(hint([lead("a"), lead("b")])).toContain("joins that record, which keeps its owner");
  });

  it("does not for a lead that is already a candidate", () => {
    const text = hint([lead("a", { id: "c1", code: 1 })]);
    expect(text).toContain("Deepa a is already a candidate.");
    expect(text).not.toContain("joins that record");
  });
});
