// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, pageOf, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { AutomationPersonPicker } from "./automation-person-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const person = (n: number) => ({ id: `u${n}`, name: `Deepa ${n}`, email: `deepa${n}@example.com`, role: "RECRUITER" });
const people = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => person(from + i));

function renderPicker(selected: { id: string; title: string; detail: string } | null = null) {
  const onSelect = vi.fn();
  renderWithQuery(<AutomationPersonPicker id="person" label="Person" selected={selected} onSelect={onSelect} />);
  return { onSelect };
}

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("AutomationPersonPicker", () => {
  it("reads the first small page of people with no search term", async () => {
    answerGets(api.GET, { "/employees": () => apiOk(pageOf([person(1)], 1, 1)) });
    renderPicker();
    await screen.findByRole("button", { name: /Deepa 1/ });
    expect(queriesTo(api.GET, "/employees")[0]).toEqual({ q: undefined, page: 1, pageSize: 8 });
    expect(screen.getByText("Recruiter")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("searches on the server with q from page 1", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.q ? pageOf([person(42)], 1, 1) : pageOf(people(1, 8), 1, 20)) });
    renderPicker();
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " deepa 42 " } });
    await screen.findByRole("button", { name: /Deepa 42/ });
    expect(queriesTo(api.GET, "/employees").at(-1)).toEqual({ q: "deepa 42", page: 1, pageSize: 8 });
  });

  it("appends the next page on Show more and stops at the last page", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.page === 2 ? pageOf(people(9, 10), 2, 10) : pageOf(people(1, 8), 1, 10)) });
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa 10/ });
    expect(queriesTo(api.GET, "/employees")[1]).toEqual({ q: undefined, page: 2, pageSize: 8 });
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("names the chosen person when no loaded page holds them", async () => {
    answerGets(api.GET, { "/employees": () => apiOk(pageOf([person(1)], 1, 300)) });
    renderPicker({ id: "u250", title: "Deepa 250", detail: "Team lead" });
    await screen.findByRole("button", { name: /Deepa 1/ });
    expect(screen.getByText(/Chosen:/).textContent).toContain("Deepa 250");
  });

  it("passes the chosen person", async () => {
    answerGets(api.GET, { "/employees": () => apiOk(pageOf([person(1)], 1, 1)) });
    const { onSelect } = renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa 1/ }));
    expect(onSelect).toHaveBeenCalledWith({ id: "u1", title: "Deepa 1", detail: "Recruiter" });
  });

  it("says no one matches on an empty page", async () => {
    answerGets(api.GET, { "/employees": () => apiOk(pageOf([], 1, 0)) });
    renderPicker();
    expect(await screen.findByText("No one matches.")).toBeTruthy();
  });

  it("shows the API's sentence when the list fails", async () => {
    answerGets(api.GET, { "/employees": () => apiRefused(403, "You can't list people.") });
    renderPicker();
    expect(await screen.findByText("You can't list people.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("list")).toBeNull());
  });
});
