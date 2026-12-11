// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, pageOf, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { AssigneePicker } from "./assignee-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));

const PATH = "/reports/workload/assignable-people";
type Person = { id: string; name: string; role: "TL" | "RECRUITER"; designation: null; openJobs: number; capacity: number; level: "OK" };
const person = (n: number, openJobs = 1): Person => ({ id: `r${n}`, name: n === 0 ? "Deepa (me)" : `Deepa ${n}`, role: "RECRUITER", designation: null, openJobs, capacity: 5, level: "OK" });
const people = (from: number, to: number, openJobs: Record<number, number> = {}) =>
  Array.from({ length: to - from + 1 }, (_, i) => person(from + i, openJobs[from + i] ?? 1));
const matches = () => within(screen.getByRole("list", { name: "Assign a team lead or recruiter matches" }));

/** Answers the people endpoint 8 rows a page out of `all` (per search term), the way the API pages it. */
function answer(all: (q: unknown) => Person[]) {
  answerGets(api.GET, {
    [PATH]: (query) => {
      const rows = all(query.q);
      const page = Number(query.page ?? 1);
      return apiOk(pageOf(rows.slice((page - 1) * 8, page * 8), page, rows.length));
    },
  });
}

function renderPicker({ selected = null as { id: string; title: string; detail: string } | null } = {}) {
  const onSelect = vi.fn();
  renderWithQuery(<AssigneePicker selected={selected} onSelect={onSelect} requirementId="req-1" />);
  return { onSelect };
}

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("AssigneePicker (T-2454, T-2444aa)", () => {
  it("reads the first page from the server, 8 rows, leaving out people already on the requirement", async () => {
    answer(() => people(1, 12));
    renderPicker();
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    expect(queriesTo(api.GET, PATH)).toEqual([{ q: undefined, excludeRequirementId: "req-1", page: 1, pageSize: 8 }]);
    expect(matches().getAllByRole("listitem")).toHaveLength(8);
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });

  it("asks the API for the next page on Show more, and stops at the last one", async () => {
    answer(() => people(1, 12));
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa 12/ });
    expect(matches().getAllByRole("listitem")).toHaveLength(12);
    expect(queriesTo(api.GET, PATH).map((q) => q.page)).toEqual([1, 2]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("shows each person's load and suggests the one with the most room among the rows shown", async () => {
    answer(() => people(1, 5, { 4: 0 }));
    renderPicker();
    const suggested = await screen.findByRole("button", { name: /Deepa 4/ });
    expect(suggested.textContent).toContain("Suggested");
    expect(suggested.textContent).toContain("0 of 5 open jobs");
    expect(screen.getAllByText(/Suggested/)).toHaveLength(1);
  });

  it("marks no one Suggested when everyone is at their capacity", async () => {
    answer(() => people(1, 2, { 1: 5, 2: 5 }));
    renderPicker();
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    expect(screen.queryByText(/Suggested/)).toBeNull();
  });

  it("names the caller's own row with (you)", async () => {
    answer(() => [{ ...person(1), id: "me", name: "Deepa Me" }]);
    renderPicker();
    expect(await screen.findByRole("button", { name: /Deepa Me \(you\)/ })).toBeTruthy();
  });

  it("searches on the server with q and starts again at page 1", async () => {
    answer((q) => (q ? people(40, 52) : people(1, 12)));
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa 12/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 4" } });
    await screen.findByRole("button", { name: /Deepa 40/ });
    expect(queriesTo(api.GET, PATH).at(-1)).toEqual({ q: "deepa 4", excludeRequirementId: "req-1", page: 1, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(8);
  });

  it("names the chosen person when the list doesn't hold them", async () => {
    answer(() => people(1, 2));
    renderPicker({ selected: { id: "r250", title: "Deepa 250", detail: "Recruiter" } });
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    expect(screen.getByText(/Chosen:/).textContent).toContain("Deepa 250");
  });

  it("says no one is left with no search, and nothing matches with one", async () => {
    answer(() => []);
    renderPicker();
    expect(await screen.findByText("No one left to assign.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("No one you can assign matches.")).toBeTruthy();
  });

  it("selects the person clicked", async () => {
    answer(() => people(1, 2));
    const { onSelect } = renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa 2/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "r2", title: "Deepa 2" }));
  });

  it("shows the API's sentence when the list fails", async () => {
    answerGets(api.GET, { [PATH]: () => apiRefused(403, "You can't list people.") });
    renderPicker();
    expect(await screen.findByText("You can't list people.")).toBeTruthy();
  });
});
