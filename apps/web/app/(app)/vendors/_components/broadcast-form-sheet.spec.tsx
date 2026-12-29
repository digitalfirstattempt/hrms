// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, pageOf, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { BroadcastFormSheet } from "./broadcast-form-sheet";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const show = () => renderWithQuery(<BroadcastFormSheet open onOpenChange={vi.fn()} onSent={vi.fn()} />, { open: false });
const vendor = (n: number) => ({ id: `v${n}`, name: `Vendor ${n}`, code: n });
const vendors = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => vendor(from + i));

describe("BroadcastFormSheet job picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "Open job",
    path: "/requirements",
    row: (n) => ({ id: `r${n}`, code: n, title: `Deepa ${n}`, client: { name: "Deepa Textiles" } }),
    show,
    filters: { status: "OPEN" },
  });
});

describe("BroadcastFormSheet vendors (T-2444b)", () => {
  it("searches active vendors on the server and keeps the ticked ones as chips", async () => {
    answerGets(api.GET, { "/vendors": (q) => apiOk(q.q ? pageOf([vendor(42)], 1, 1) : pageOf(vendors(1, 8), 1, 10)) });
    show();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Vendor 2/ }));
    fireEvent.change(screen.getByLabelText("Search vendors"), { target: { value: " 42 " } });
    expect(await screen.findByRole("checkbox", { name: /Vendor 42/ })).toBeTruthy();
    expect(queriesTo(api.GET, "/vendors")).toEqual([
      { q: undefined, status: "ACTIVE", page: 1, pageSize: 8 },
      { q: "42", status: "ACTIVE", page: 1, pageSize: 8 },
    ]);
    expect(screen.queryByRole("checkbox", { name: /Vendor 2/ })).toBeNull();
    expect(screen.getByText("(1 chosen)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Vendor 2" }));
    expect(screen.getByText("(0 chosen)")).toBeTruthy();
  });

  it("adds the next page of vendors and stops at the last", async () => {
    answerGets(api.GET, { "/vendors": (q) => apiOk(q.page === 2 ? pageOf(vendors(9, 10), 2, 10) : pageOf(vendors(1, 8), 1, 10)) });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("checkbox", { name: /Vendor 10/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /^Vendor 1(?!\d)/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("says so when no vendor matches or the list fails", async () => {
    answerGets(api.GET, {});
    show();
    expect(await screen.findByText("No active vendors match.")).toBeTruthy();
    cleanup();
    answerGets(api.GET, { "/vendors": () => apiRefused(403, "No.") });
    show();
    expect(await screen.findByText("Could not load vendors.")).toBeTruthy();
  });
});
