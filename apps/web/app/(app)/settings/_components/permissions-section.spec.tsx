// @vitest-environment jsdom
import { PERMISSION_MODULE_KEYS, permissionActionsOf, permissionModuleLabel } from "@fa/shared";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, openPickers, pageOf, pickerText, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { PermissionsSection } from "./permissions-section";

const api = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const person = (n: number, role = "RECRUITER") => ({ id: `u${n}`, name: `Deepa ${n}`, email: `deepa${n}@example.com`, role });
const people = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => person(from + i));
const matches = () => within(screen.getByRole("list", { name: "Person matches" }));

async function openPersonPicker() {
  const user = userEvent.setup();
  renderWithQuery(<PermissionsSection />);
  await user.click(screen.getByRole("combobox", { name: "Set permissions for" }));
  await user.click(await screen.findByRole("option", { name: "One person" }));
  openPickers();
}

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("PermissionsSection person picker", () => {
  it("reads the first small page of people with no search term and leaves the Owner out", async () => {
    answerGets(api.GET, { "/employees": () => apiOk(pageOf([person(1), person(2, "BOSS")], 1, 2)) });
    await openPersonPicker();
    await screen.findByRole("button", { name: /Deepa 1/ });
    expect(queriesTo(api.GET, "/employees")[0]).toEqual({ q: undefined, page: 1, pageSize: 8 });
    expect(screen.getByText("deepa1@example.com · Recruiter")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Deepa 2/ })).toBeNull();
  });

  it("searches on the server with q from page 1", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.q ? pageOf([person(42)], 1, 1) : pageOf(people(1, 8), 1, 20)) });
    await openPersonPicker();
    await screen.findByRole("button", { name: /Deepa 1(?!\d)/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa 42/ });
    expect(queriesTo(api.GET, "/employees").at(-1)).toEqual({ q: "deepa 42", page: 1, pageSize: 8 });
  });

  it("appends the next page on Show more, and a person on it can be chosen with their role", async () => {
    answerGets(api.GET, {
      "/employees": (q) => apiOk(q.page === 2 ? pageOf([person(9, "TL")], 2, 9) : pageOf(people(1, 8), 1, 9)),
    });
    await openPersonPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    const ninth = await screen.findByRole("button", { name: /Deepa 9/ });
    expect(queriesTo(api.GET, "/employees")[1]).toEqual({ q: undefined, page: 2, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(9);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    fireEvent.click(ninth);
    await vi.waitFor(() => expect(pickerText()).toContain("Deepa 9"));
    expect(queriesTo(api.GET, "/permissions").at(-1)).toMatchObject({ userId: "u9" });
  });

  it("keeps the chosen person named when a search hides them", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.q ? pageOf([person(42)], 1, 1) : pageOf([person(1)], 1, 1)) });
    await openPersonPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa 1/ }));
    openPickers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa 42/ });
    expect(pickerText()).toContain("Deepa 1");
  });

  it("shows the API's sentence when the people list fails", async () => {
    answerGets(api.GET, { "/employees": () => apiRefused(403, "You can't list people.") });
    await openPersonPicker();
    expect(await screen.findByText("You can't list people.")).toBeTruthy();
  });
});

describe("PermissionsSection modules (T-2135)", () => {
  it("lists every module with its plain label, and only the actions a route enforces", async () => {
    answerGets(api.GET, { "/permissions": () => apiOk(pageOf([], 1, 0)) });
    renderWithQuery(<PermissionsSection />);
    const receipts = await screen.findByRole("group", { name: "Receipts" });
    expect(within(receipts).getAllByRole("combobox").map((c) => c.id)).toEqual(["permission-receipts-view", "permission-receipts-create", "permission-receipts-edit", "permission-receipts-delete"]);
    for (const key of PERMISSION_MODULE_KEYS) {
      const group = screen.getByRole("group", { name: permissionModuleLabel(key) });
      expect(within(group).getAllByRole("combobox"), key).toHaveLength(permissionActionsOf(key).length);
    }
  });
});
