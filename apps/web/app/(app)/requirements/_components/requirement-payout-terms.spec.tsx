// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { Requirement } from "./queries";

const mocks = vi.hoisted(() => ({ role: "MANAGER", pages: {} as Record<number, unknown>, asked: [] as number[], set: vi.fn() }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("./queries", () => ({
  usePayoutTerms: (_id: string, page = 1) => {
    mocks.asked.push(page);
    return { data: mocks.pages[page], isPending: false, error: null, refetch: vi.fn() };
  },
  usePayoutTermChanges: () => ({ data: { items: [], total: 0, page: 1, pageSize: 25 }, isPending: false, error: null }),
  useSetPayoutTerm: () => ({ mutate: mocks.set, isPending: false, error: null }),
  useSetSamePayoutTerm: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));

import { RequirementPayoutTerms } from "./requirement-payout-terms";

const person = (id: string, name: string) => ({ id, name, role: "RECRUITER" });
const term = (user: unknown, vendor: unknown = null) => ({ id: `t-${JSON.stringify(user ?? vendor)}`, user, vendor, kind: "FLAT_PER_JOINING", amountPaise: 500_000, basisPoints: null, slabs: null, margin: null, updatedAt: "2026-12-01T00:00:00.000Z" });
const pageOf = (over: Record<string, unknown> = {}) => ({ items: [], total: 0, page: 1, pageSize: 100, unsetRecruiters: [], unsetVendors: [], vendorCount: 0, clientFee: null, ...over });
const requirement = { id: "r1", assignments: [{ user: person("u1", "Deepa One") }, { user: person("u2", "Deepa Two") }] } as unknown as Requirement;
const show = (canEdit = true) => render(<RequirementPayoutTerms requirement={requirement} canEdit={canEdit} />);

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "MANAGER";
  mocks.pages = {};
  mocks.asked = [];
  mocks.set.mockReset();
});
afterEach(cleanup);

describe("RequirementPayoutTerms (T-2140)", () => {
  it("does not call a recruiter whose term is on a later page one with no term", () => {
    // 101 terms: Deepa Two's is on page 2, and the API names nobody without a term.
    mocks.pages = { 1: pageOf({ items: [term(person("u1", "Deepa One"))], total: 101 }) };
    show();
    expect(screen.queryByText(/no term yet/)).toBeNull();
  });

  it("lists who the API names, and Set payout opens their term", () => {
    mocks.pages = { 1: pageOf({ items: [term(person("u1", "Deepa One"))], total: 1, unsetRecruiters: [person("u2", "Deepa Two")] }) };
    show();
    const row = screen.getByText("Deepa Two: no term yet").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Set payout of Deepa Two" }));
    expect(screen.getByRole("dialog", { name: "Payout of Deepa Two" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Amount per joining/), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save payout" }));
    expect(mocks.set.mock.calls[0]?.[0]).toMatchObject({ party: { userId: "u2" }, body: { amountPaise: 500_000 } });
  });

  it("pages through the terms when they do not fit one page", () => {
    mocks.pages = {
      1: pageOf({ items: [term(person("u1", "Deepa One"))], total: 101 }),
      2: pageOf({ items: [term(person("u2", "Deepa Two"))], total: 101, page: 2 }),
    };
    show();
    expect(screen.getByText("Showing 1–100 of 101")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(mocks.asked.at(-1)).toBe(2);
    expect(screen.getByRole("button", { name: "Edit payout of Deepa Two" })).toBeTruthy();
  });

  it("shows no pager when they fit, and says so when there is none", () => {
    mocks.pages = { 1: pageOf() };
    show();
    expect(screen.getByText("No payout terms are set yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Next/ })).toBeNull();
  });

  it("counts every vendor on the job in Set for all, not only those on the page", async () => {
    mocks.pages = { 1: pageOf({ items: [term(null, { id: "v1", name: "Deepa Staffing" })], total: 120, vendorCount: 118 }) };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Set for all" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Who" }));
    expect(await screen.findByRole("option", { name: "All vendors (118)" })).toBeTruthy();
  });

  it("shows a recruiter only their own term, with nothing to set, and nothing at all without one", () => {
    mocks.role = "RECRUITER";
    mocks.pages = { 1: pageOf({ items: [term(person("me", "Deepa Me"))], total: 1 }) };
    show(false);
    expect(screen.getByText("Your payout on this job")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /payout/i })).toBeNull();
    cleanup();
    mocks.pages = { 1: pageOf() };
    expect(show(false).container.firstChild).toBeNull();
  });
});
