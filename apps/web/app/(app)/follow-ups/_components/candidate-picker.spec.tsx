// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CandidatePicker } from "./candidate-picker";

const h = vi.hoisted(() => ({ result: {} as Record<string, unknown>, calls: [] as Array<[string, number, boolean]> }));
vi.mock("./queries", () => ({
  useCandidateSearch: (q: string, size: number, enabled: boolean) => {
    h.calls.push([q, size, enabled]);
    return h.result;
  },
}));

const found = (items: unknown[]) => ({ data: { items }, isPending: false, error: null });

beforeEach(() => {
  h.calls = [];
  h.result = found([{ id: "c1", code: 5, name: "Deepa", currentCompany: "Acme", currentLocation: "Pune" }]);
});
afterEach(cleanup);

describe("CandidatePicker", () => {
  it("lists matches with company and code and picks one", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<CandidatePicker id="candidate" value={null} onChange={onChange} />);
    expect(screen.getByText("Acme")).toBeTruthy();
    expect(screen.getByText("CAND-0005")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Deepa/ }));
    expect(onChange).toHaveBeenCalledWith({ id: "c1", code: 5, name: "Deepa" });
  });

  it("falls back to the location, then to a hint", () => {
    h.result = found([
      { id: "c1", code: 5, name: "Deepa", currentCompany: null, currentLocation: "Pune" },
      { id: "c2", code: 6, name: "Asha", currentCompany: null, currentLocation: null },
    ]);
    render(<CandidatePicker id="candidate" value={null} onChange={vi.fn()} />);
    expect(screen.getByText("Pune")).toBeTruthy();
    expect(screen.getByText("No company or place yet")).toBeTruthy();
  });

  it("searches with the typed text trimmed", async () => {
    const user = userEvent.setup();
    render(<CandidatePicker id="candidate" value={null} onChange={vi.fn()} />);
    await user.type(screen.getByRole("searchbox"), " dee ");
    const last = h.calls.at(-1);
    expect(last?.[0]).toBe("dee");
    expect(last?.[2]).toBe(true);
  });

  it("shows loading, empty and error states", () => {
    h.result = { data: undefined, isPending: true, error: null };
    const first = render(<CandidatePicker id="candidate" value={null} onChange={vi.fn()} />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    first.unmount();
    h.result = found([]);
    const second = render(<CandidatePicker id="candidate" value={null} onChange={vi.fn()} />);
    expect(screen.getByText("No candidates found.")).toBeTruthy();
    second.unmount();
    h.result = { data: undefined, isPending: false, error: new Error("boom") };
    render(<CandidatePicker id="candidate" value={null} onChange={vi.fn()} />);
    expect(screen.getByText("Could not load candidates. Try again.")).toBeTruthy();
  });

  it("shows the chosen candidate, stops searching and lets them be removed", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<CandidatePicker id="candidate" value={{ id: "c1", code: 5, name: "Deepa" }} onChange={onChange} />);
    expect(screen.getByText("Deepa")).toBeTruthy();
    expect(screen.getByText("CAND-0005")).toBeTruthy();
    expect(h.calls.at(-1)?.[2]).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove Deepa" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
