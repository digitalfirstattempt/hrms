// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, closeDropdown, openRecipientPicker, pageOf, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { RecipientChooser, toggled, type Chosen } from "./requirement-recipients";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: "MANAGER" }) }));

const PEOPLE = "/reports/workload/assignable-people";
const person = (n: number) => ({ id: `u${n}`, name: `Deepa ${n}`, role: n % 2 ? "RECRUITER" : "TL", designation: null, openJobs: 0, capacity: 5, level: "OK" });
const vendor = (n: number) => ({ id: `v${n}`, name: `Deepa Staffing ${n}`, code: n });
const many = <T,>(make: (n: number) => T, count: number) => Array.from({ length: count }, (_, i) => make(i + 1));
const pageAnswer = (all: unknown[]) => (query: Record<string, unknown>) => {
  const page = Number(query.page ?? 1);
  return apiOk(pageOf(all.slice((page - 1) * 8, page * 8), page, all.length));
};

/** The chooser with its ticks held in state, as a parent would. */
function Harness({ canShareVendors = true, showPeople = true, adding = false }) {
  const [people, setPeople] = useState<Chosen>(new Map());
  const [vendors, setVendors] = useState<Chosen>(new Map());
  return (
    <RecipientChooser
      requirementId={adding ? undefined : "req-1"}
      people={people}
      vendors={vendors}
      onPerson={(id, label) => setPeople((p) => toggled(p, id, label))}
      onVendor={(id, label) => setVendors((v) => toggled(v, id, label))}
      canShareVendors={canShareVendors}
      showPeople={showPeople}
    />
  );
}

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
  answerGets(api.GET, { [PEOPLE]: pageAnswer(many(person, 12)), "/vendors": pageAnswer(many(vendor, 10)) });
});
afterEach(cleanup);

describe("toggled", () => {
  it("ticks an id with its label, unticks it the second time, and leaves the old map alone", () => {
    const empty: Chosen = new Map();
    const one = toggled(empty, "a", "Deepa A");
    expect([...one]).toEqual([["a", "Deepa A"]]);
    expect(empty.size).toBe(0);
    expect(toggled(one, "a", "Deepa A").size).toBe(0);
    expect([...toggled(one, "b", "Deepa B").keys()]).toEqual(["a", "b"]);
  });
});

const PEOPLE_GROUP = /Team leads and recruiters/;
const VENDORS_GROUP = /^Vendors/;
const checks = (list: string) => within(screen.getByRole("list", { name: list })).getAllByRole("checkbox");

describe("RecipientChooser (T-2454)", () => {
  it("starts closed: each field says what to choose, and no list has been read", async () => {
    renderWithQuery(<Harness />);
    expect(screen.getByRole("combobox", { name: "Team leads and recruiters" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("combobox", { name: "Vendors" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("reads 8 people a page, leaving out those already on the requirement, when opened", async () => {
    renderWithQuery(<Harness />);
    openRecipientPicker(PEOPLE_GROUP);
    await screen.findByRole("checkbox", { name: /Deepa 1(?!\d)/ });
    expect(queriesTo(api.GET, PEOPLE)).toEqual([{ q: undefined, excludeRequirementId: "req-1", page: 1, pageSize: 8 }]);
    expect(checks("Team leads and recruiters choices")).toHaveLength(8);
  });

  it("reads 8 active vendors a page when opened", async () => {
    renderWithQuery(<Harness />);
    openRecipientPicker(VENDORS_GROUP);
    await screen.findByRole("checkbox", { name: /Deepa Staffing 1(?!\d)/ });
    expect(queriesTo(api.GET, "/vendors")).toEqual([{ q: undefined, status: "ACTIVE", page: 1, pageSize: 8 }]);
  });

  it("asks for no exclusion while a requirement is being added", async () => {
    renderWithQuery(<Harness adding />);
    openRecipientPicker(PEOPLE_GROUP);
    await screen.findByRole("checkbox", { name: /Deepa 1(?!\d)/ });
    expect(queriesTo(api.GET, PEOPLE)[0]?.excludeRequirementId).toBeUndefined();
  });

  it("loads the next page of people on Show more, and the last page has no button", async () => {
    renderWithQuery(<Harness canShareVendors={false} />);
    openRecipientPicker(PEOPLE_GROUP);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("checkbox", { name: /Deepa 12/ });
    expect(checks("Team leads and recruiters choices")).toHaveLength(12);
    expect(queriesTo(api.GET, PEOPLE).map((q) => q.page)).toEqual([1, 2]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("loads the next page of vendors on Show more", async () => {
    renderWithQuery(<Harness showPeople={false} />);
    openRecipientPicker(VENDORS_GROUP);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("checkbox", { name: /Deepa Staffing 10/ });
    expect(queriesTo(api.GET, "/vendors").map((q) => q.page)).toEqual([1, 2]);
  });

  it("stays open while people are ticked, says how many are chosen, and closes on Escape", async () => {
    renderWithQuery(<Harness canShareVendors={false} />);
    openRecipientPicker(PEOPLE_GROUP);
    fireEvent.click(await screen.findByRole("checkbox", { name: /Deepa 1(?!\d)/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Deepa 2/ }));
    expect(screen.getByRole("searchbox", { name: "Search people" })).toBeTruthy();
    closeDropdown();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Team leads and recruiters, 2 chosen" }).textContent).toBe("2 chosen");
  });

  it("searches people on the server and keeps what was ticked before the search", async () => {
    answerGets(api.GET, {
      [PEOPLE]: (query) => pageAnswer(query.q ? [person(40)] : many(person, 3))(query),
      "/vendors": pageAnswer([]),
    });
    renderWithQuery(<Harness canShareVendors={false} />);
    openRecipientPicker(PEOPLE_GROUP);
    fireEvent.click(await screen.findByRole("checkbox", { name: /Deepa 1(?!\d)/ }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search people" }), { target: { value: "deepa 4" } });
    await screen.findByRole("checkbox", { name: /Deepa 40/ });
    expect(queriesTo(api.GET, PEOPLE).at(-1)).toMatchObject({ q: "deepa 4", page: 1 });
    closeDropdown();
    expect(within(screen.getByRole("list", { name: "Chosen" })).getByText("Deepa 1")).toBeTruthy();
  });

  it("a chip's remove button unticks the person", async () => {
    renderWithQuery(<Harness canShareVendors={false} />);
    openRecipientPicker(PEOPLE_GROUP);
    fireEvent.click(await screen.findByRole("checkbox", { name: /Deepa 2/ }));
    closeDropdown();
    expect(screen.getByRole("combobox", { name: "Team leads and recruiters, 1 chosen" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("list", { name: "Chosen" })).getByRole("button", { name: "Remove Deepa 2" }));
    expect(screen.getByRole("combobox", { name: "Team leads and recruiters" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Chosen" })).toBeNull();
  });

  it("without the vendors permission shows no vendor field and asks for no vendors", async () => {
    renderWithQuery(<Harness canShareVendors={false} />);
    openRecipientPicker(PEOPLE_GROUP);
    await screen.findByRole("checkbox", { name: /Deepa 1(?!\d)/ });
    expect(screen.queryByRole("group", { name: /Vendors/ })).toBeNull();
    expect(queriesTo(api.GET, "/vendors")).toHaveLength(0);
  });

  it("without people to choose (no requirements assign) shows no people field and asks for no people", async () => {
    renderWithQuery(<Harness showPeople={false} />);
    openRecipientPicker(VENDORS_GROUP);
    await screen.findByRole("checkbox", { name: /Deepa Staffing 1(?!\d)/ });
    expect(screen.queryByRole("group", { name: PEOPLE_GROUP })).toBeNull();
    expect(queriesTo(api.GET, PEOPLE)).toHaveLength(0);
  });

  it("names the caller's own row with (you), and shows the vendor empty hint", async () => {
    answerGets(api.GET, { [PEOPLE]: pageAnswer([{ ...person(1), id: "me", name: "Deepa Me" }]), "/vendors": pageAnswer([]) });
    renderWithQuery(<Harness />);
    openRecipientPicker(PEOPLE_GROUP);
    expect(await screen.findByRole("checkbox", { name: /Deepa Me \(you\)/ })).toBeTruthy();
    closeDropdown();
    openRecipientPicker(VENDORS_GROUP);
    expect(await screen.findByText("No active vendors.")).toBeTruthy();
  });

  it("says no one is left when the list is empty with no search", async () => {
    answerGets(api.GET, { [PEOPLE]: pageAnswer([]), "/vendors": pageAnswer([]) });
    renderWithQuery(<Harness />);
    openRecipientPicker(PEOPLE_GROUP);
    expect(await screen.findByText("No one left to assign.")).toBeTruthy();
  });

  it("shows the API's sentence when a list fails", async () => {
    answerGets(api.GET, { [PEOPLE]: () => apiRefused(403, "You can't list people."), "/vendors": pageAnswer([]) });
    renderWithQuery(<Harness />);
    openRecipientPicker(PEOPLE_GROUP);
    expect(await screen.findByText("You can't list people.")).toBeTruthy();
  });
});
