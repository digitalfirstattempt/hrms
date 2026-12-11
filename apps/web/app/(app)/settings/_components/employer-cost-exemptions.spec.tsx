// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, openPickers, pageOf, pickerText, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { EmployerCostExemptions } from "./employer-cost-exemptions";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const person = (n: number) => ({ id: `u${n}`, name: `Deepa ${n}`, email: `deepa${n}@example.com`, role: "RECRUITER" });
const people = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => person(from + i));
const matches = () => within(screen.getByRole("list", { name: "Person matches" }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("EmployerCostExemptions person picker", () => {
  it("reads the first small page of people with no search term", async () => {
    answerGets(api.GET, { "/employees": () => apiOk(pageOf([person(1)], 1, 1)) });
    renderWithQuery(<EmployerCostExemptions canEdit />);
    await screen.findByRole("button", { name: /Deepa 1/ });
    expect(queriesTo(api.GET, "/employees")[0]).toEqual({ q: undefined, page: 1, pageSize: 8 });
    expect(screen.getByText("deepa1@example.com")).toBeTruthy();
  });

  it("searches on the server with q from page 1", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.q ? pageOf([person(42)], 1, 1) : pageOf(people(1, 8), 1, 20)) });
    renderWithQuery(<EmployerCostExemptions canEdit />);
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa 42/ });
    expect(queriesTo(api.GET, "/employees").at(-1)).toEqual({ q: "deepa 42", page: 1, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(1);
  });

  it("appends the next page on Show more and stops at the last page", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.page === 2 ? pageOf(people(9, 9), 2, 9) : pageOf(people(1, 8), 1, 9)) });
    renderWithQuery(<EmployerCostExemptions canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa 9/ });
    expect(queriesTo(api.GET, "/employees")[1]).toEqual({ q: undefined, page: 2, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(9);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("keeps the chosen person named when a search hides them", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.q ? pageOf([person(42)], 1, 1) : pageOf([person(1)], 1, 1)) });
    renderWithQuery(<EmployerCostExemptions canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: /Deepa 1/ }));
    openPickers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa 42/ });
    expect(pickerText()).toContain("Deepa 1");
  });

  it("shows no picker to a reader who may not edit", async () => {
    answerGets(api.GET, {});
    renderWithQuery(<EmployerCostExemptions canEdit={false} />);
    await screen.findByText(/No one is exempt/);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("shows the API's sentence when the people list fails", async () => {
    answerGets(api.GET, { "/employees": () => apiRefused(403, "You can't list people.") });
    renderWithQuery(<EmployerCostExemptions canEdit />);
    expect(await screen.findByText("You can't list people.")).toBeTruthy();
  });
});
