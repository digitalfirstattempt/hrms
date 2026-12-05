// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { AssigneePicker } from "./assignee-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "BOSS" }) }));

type Person = { id: string; name: string; role: "TL" | "RECRUITER"; reportsToId: string | null };
const recruiter = (n: number): Person => ({ id: `r${n}`, name: `Deepa ${n}`, role: "RECRUITER", reportsToId: null });
const recruiters = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => recruiter(from + i));
const matches = () => within(screen.getByRole("list", { name: "Assign a team lead or recruiter matches" }));

/** Answers the two role lists (`tls`, `recs` per search term) and the load lookup (`openJobs` per id, capacity 5). */
function answer({
  tls = () => [] as Person[],
  recs,
  total,
  openJobs = {},
}: {
  tls?: (q: unknown) => Person[];
  recs: (q: unknown) => Person[];
  total?: number;
  openJobs?: Record<string, number>;
}) {
  answerGets(api.GET, {
    "/employees": (query) => {
      const items = query.role === "TL" ? tls(query.q) : recs(query.q);
      return apiOk({ items, page: 1, pageSize: 100, total: query.role === "RECRUITER" && total !== undefined ? total : items.length });
    },
    "/reports/workload/assignees": (query) =>
      apiOk({ items: (query.userIds as string[]).map((userId) => ({ userId, openJobs: openJobs[userId] ?? 1, capacity: 5 })) }),
  });
}

function renderPicker({ assigned = [] as string[], selected = null as { id: string; title: string; detail: string } | null } = {}) {
  const onSelect = vi.fn();
  renderWithQuery(<AssigneePicker selected={selected} onSelect={onSelect} assignedIds={new Set(assigned)} />);
  return { onSelect };
}

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("AssigneePicker", () => {
  it("reads each role's matches from the server with no search term and shows the first 8", async () => {
    answer({ recs: () => recruiters(1, 12) });
    renderPicker();
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    expect(queriesTo(api.GET, "/employees")).toEqual([
      { role: "TL", q: undefined, pageSize: 100 },
      { role: "RECRUITER", q: undefined, pageSize: 100 },
    ]);
    expect(matches().getAllByRole("listitem")).toHaveLength(8);
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });

  it("shows the next 8 ranked rows on Show more without asking the API again, and stops at the end", async () => {
    answer({ recs: () => recruiters(1, 12) });
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa 12/ });
    expect(matches().getAllByRole("listitem")).toHaveLength(12);
    expect(queriesTo(api.GET, "/employees")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("ranks the whole loaded list by load, so the person with the most room is first and Suggested", async () => {
    answer({ recs: () => recruiters(1, 12), openJobs: { r11: 0 } });
    renderPicker();
    const first = await screen.findByRole("button", { name: /Deepa 11/ });
    expect(matches().getAllByRole("listitem")[0]?.textContent).toContain("Deepa 11");
    expect(first.textContent).toContain("Suggested");
    expect(first.textContent).toContain("0 of 5 open jobs");
  });

  it("marks no one Suggested when the first has no room left", async () => {
    answer({ recs: () => recruiters(1, 2), openJobs: { r1: 5, r2: 5 } });
    renderPicker();
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    expect(screen.queryByText(/Suggested/)).toBeNull();
  });

  it("searches on the server with q and starts again at 8 rows", async () => {
    answer({ recs: (q) => (q ? recruiters(40, 52) : recruiters(1, 12)) });
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa 12/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 4" } });
    await screen.findByRole("button", { name: /Deepa 40/ });
    expect(queriesTo(api.GET, "/employees").slice(-2)).toEqual([
      { role: "TL", q: "deepa 4", pageSize: 100 },
      { role: "RECRUITER", q: "deepa 4", pageSize: 100 },
    ]);
    expect(matches().getAllByRole("listitem")).toHaveLength(8);
  });

  it("leaves out people already on the requirement", async () => {
    answer({ recs: () => recruiters(1, 2) });
    renderPicker({ assigned: ["r1"] });
    await screen.findByRole("button", { name: /Deepa 2/ });
    expect(screen.queryByRole("button", { name: /Deepa 1(?!\d)/ })).toBeNull();
  });

  it("names the chosen person when the list doesn't hold them", async () => {
    answer({ recs: () => recruiters(1, 2) });
    renderPicker({ selected: { id: "r250", title: "Deepa 250", detail: "Recruiter" } });
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    expect(screen.getByText(/Chosen:/).textContent).toContain("Deepa 250");
  });

  it("asks for a search when a role has more matches than one page", async () => {
    answer({ recs: () => [], total: 150 });
    renderPicker();
    expect(await screen.findByText("There are too many people to list. Search by name.")).toBeTruthy();
  });

  it("says no one is left when everyone is assigned, and nothing matches on an empty search", async () => {
    answer({ recs: (q) => (q ? [] : recruiters(1, 1)) });
    renderPicker({ assigned: ["r1"] });
    expect(await screen.findByText("No one left to assign.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("No one you can assign matches.")).toBeTruthy();
  });

  it("shows the API's sentence when a role list fails", async () => {
    answerGets(api.GET, { "/employees": () => apiRefused(403, "You can't list people.") });
    renderPicker();
    expect(await screen.findByText("You can't list people.")).toBeTruthy();
  });

  it("never asks the API for a page past the loaded ones", async () => {
    answer({ recs: () => recruiters(1, 9) });
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa 9/ });
    expect(queriesTo(api.GET, "/employees").every((q) => q.page === undefined)).toBe(true);
  });
});
