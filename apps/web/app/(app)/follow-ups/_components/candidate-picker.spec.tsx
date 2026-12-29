// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { useState } from "react";
import { answerGets, apiOk, openPickers, pageOf, pickerText, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { CandidatePicker } from "./candidate-picker";
import type { FollowUpCandidate } from "./queries";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const candidate = (n: number) => ({ id: `c${n}`, code: n, name: `Deepa ${n}`, currentCompany: null, currentLocation: "Pune" });
const onChange = vi.fn();
function Harness() {
  const [value, setValue] = useState<FollowUpCandidate | null>(null);
  const change = (next: FollowUpCandidate | null) => {
    onChange(next);
    setValue(next);
  };
  return <CandidatePicker id="candidateId" value={value} onChange={change} />;
}

describe("Follow-up CandidatePicker (T-2444b)", () => {
  itPagesAndSearches(api.GET, { label: "Candidate", path: "/candidates", row: candidate, show: () => renderWithQuery(<Harness />) });

  it("gives id, code and name, and Remove clears the optional choice", async () => {
    answerGets(api.GET, { "/candidates": () => apiOk(pageOf([candidate(1)], 1, 1)) });
    renderWithQuery(<Harness />);
    openPickers();
    expect(await screen.findByText("CAND-0001 · Pune")).toBeTruthy();
    fireEvent.click(screen.getByText("Deepa 1"));
    expect(onChange).toHaveBeenLastCalledWith({ id: "c1", code: 1, name: "Deepa 1" });
    expect(pickerText()).toBe("Deepa 1CAND-0001");
    fireEvent.click(screen.getByRole("button", { name: "Remove Deepa 1" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(pickerText()).toBe("Search by name or phone");
  });
});
