// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { useState } from "react";
import { answerGets, apiOk, openPickers, pageOf, pickerText, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { SubmissionPicker } from "./submission-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const submission = (n: number) => ({ id: `s${n}`, stage: "SELECTED", candidate: { name: `Deepa ${n}` }, requirement: { title: "Cook", client: { name: "Deepa Textiles" } } });
const onChange = vi.fn();
function Harness({ needsJoining, error }: { needsJoining?: boolean; error?: string }) {
  const [value, setValue] = useState("");
  const change = (id: string) => {
    onChange(id);
    setValue(id);
  };
  return (
    <>
      <SubmissionPicker id="submissionId" label="Candidate" value={value} onChange={change} needsJoining={needsJoining} error={error} />
      <button type="button" onClick={() => setValue("")}>
        Clear
      </button>
    </>
  );
}

describe("SubmissionPicker (T-2444b)", () => {
  itPagesAndSearches(api.GET, { label: "Candidate", path: "/submissions", row: submission, show: () => renderWithQuery(<Harness />), filters: { needsJoining: undefined } });

  it("asks only for those a joining may be added for when told to", async () => {
    answerGets(api.GET, {});
    renderWithQuery(<Harness needsJoining />);
    expect(await screen.findByText("No candidates found.")).toBeTruthy();
    expect(api.GET).toHaveBeenCalledWith("/submissions", { params: { query: { needsJoining: true, q: undefined, page: 1, pageSize: 8 } } });
  });

  it("shows job, client and stage, gives the id, and names no one once the parent clears it", async () => {
    answerGets(api.GET, { "/submissions": () => apiOk(pageOf([submission(1)], 1, 1)) });
    renderWithQuery(<Harness />);
    openPickers();
    fireEvent.click(await screen.findByText("Deepa 1"));
    expect(onChange).toHaveBeenLastCalledWith("s1");
    expect(pickerText()).toBe("Deepa 1Cook · Deepa Textiles · Selected");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(pickerText()).toBe("Search candidate, job or client");
  });

  it("marks the field with the form's error", () => {
    answerGets(api.GET, {});
    renderWithQuery(<Harness error="Choose a candidate." />);
    expect(document.getElementById("submissionId-error")?.textContent).toBe("Choose a candidate.");
    expect(document.getElementById("submissionId")?.getAttribute("aria-invalid")).toBe("true");
  });
});
