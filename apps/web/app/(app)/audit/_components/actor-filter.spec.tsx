// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActorFilter } from "./actor-filter";

type StubProps = {
  value: string | undefined;
  options: Array<{ id: string; label: string }> | undefined;
  hasMore: boolean;
  typed: string;
  selected?: { id: string; label: string };
  unavailable: boolean;
  onChange: (v: string | undefined) => void;
  onType: (t: string) => void;
};
const h = vi.hoisted(() => ({
  actors: {} as Record<string, unknown>,
  name: {} as Record<string, unknown>,
  actorQueries: [] as string[],
  nameQueries: [] as Array<string | undefined>,
}));
vi.mock("@/components/patterns/filter-select", () => ({
  FilterSelect: (p: StubProps) => (
    <div>
      <span data-testid="state">{JSON.stringify({ value: p.value, options: p.options, hasMore: p.hasMore, typed: p.typed, selected: p.selected, unavailable: p.unavailable })}</span>
      <button onClick={() => p.onChange("u7")}>pick</button>
      <button onClick={() => p.onChange(undefined)}>clear</button>
      <button onClick={() => p.onType("dee")}>type</button>
    </div>
  ),
}));
vi.mock("./queries", () => ({
  useAuditActors: (q: string) => {
    h.actorQueries.push(q);
    return h.actors;
  },
  useAuditActorName: (id: string | undefined) => {
    h.nameQueries.push(id);
    return h.name;
  },
}));

const state = () => JSON.parse(screen.getByTestId("state").textContent ?? "{}") as Record<string, unknown>;

beforeEach(() => {
  h.actorQueries = [];
  h.nameQueries = [];
  h.actors = { data: { items: [{ id: "u1", name: "Deepa" }], total: 1 } };
  h.name = { data: undefined, isError: false };
});
afterEach(cleanup);

describe("ActorFilter", () => {
  it("offers the people from the API by name and does not look up a name for an unset filter", () => {
    render(<ActorFilter value={undefined} onChange={vi.fn()} />);
    expect(state().options).toEqual([{ id: "u1", label: "Deepa" }]);
    expect(state().hasMore).toBe(false);
    expect(h.nameQueries.at(-1)).toBeUndefined();
  });

  it("does not look a name up while the chosen person is on the page", () => {
    render(<ActorFilter value="u1" onChange={vi.fn()} />);
    expect(h.nameQueries.at(-1)).toBeUndefined();
  });

  it("looks the chosen person up when they are not on the page and passes the name on", () => {
    h.name = { data: { id: "u9", name: "Asha" }, isError: false };
    render(<ActorFilter value="u9" onChange={vi.fn()} />);
    expect(h.nameQueries.at(-1)).toBe("u9");
    expect(state().selected).toEqual({ id: "u9", label: "Asha" });
  });

  it("marks the choice unavailable when the lookup fails", () => {
    h.name = { data: undefined, isError: true };
    render(<ActorFilter value="u9" onChange={vi.fn()} />);
    expect(state().unavailable).toBe(true);
  });

  it("says there are more people than one page", () => {
    h.actors = { data: { items: [{ id: "u1", name: "Deepa" }], total: 300 } };
    render(<ActorFilter value={undefined} onChange={vi.fn()} />);
    expect(state().hasMore).toBe(true);
  });

  it("copes with the list not loaded yet", () => {
    h.actors = { data: undefined };
    render(<ActorFilter value="u9" onChange={vi.fn()} />);
    expect(state().options).toBeUndefined();
    expect(state().hasMore).toBe(false);
    expect(h.nameQueries.at(-1)).toBeUndefined();
  });

  it("reports a pick and a clear, and keeps what is typed", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ActorFilter value={undefined} onChange={onChange} />);
    await user.click(screen.getByText("pick"));
    expect(onChange).toHaveBeenCalledWith("u7");
    await user.click(screen.getByText("clear"));
    expect(onChange).toHaveBeenCalledWith(undefined);
    await user.click(screen.getByText("type"));
    expect(state().typed).toBe("dee");
  });
});
