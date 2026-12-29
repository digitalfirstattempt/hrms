// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, openPickers, pageOf, pickerText, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { RequirementVisibilityAccess } from "./requirement-visibility-access";

const api = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ useCan: () => true }));
vi.mock("@/lib/api/client", () => ({ api }));

const vendor = (n: number) => ({ id: `v${n}`, name: `Deepa Vendor ${n}`, code: n });
const vendors = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => vendor(from + i));
const matches = () => within(screen.getByRole("list", { name: "Vendor matches" }));
const visibility = { rule: { enabled: false, headStartHours: 0 }, standardFromAt: null, jobOverride: null, items: [], page: 1, pageSize: 20, total: 0 };

function answer(vendorPage: (q: Record<string, unknown>) => unknown) {
  answerGets(api.GET, { "/requirements/{id}/vendor-visibility": () => apiOk(visibility), "/vendors": vendorPage });
}

async function openVendorPicker() {
  const user = userEvent.setup();
  renderWithQuery(<RequirementVisibilityAccess requirementId="r1" />);
  await user.click(await screen.findByRole("button", { name: "Add an override" }));
  await user.click(screen.getByRole("combobox", { name: "Applies to" }));
  await user.click(await screen.findByRole("option", { name: "One vendor" }));
  openPickers();
}

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("RequirementVisibilityAccess vendor picker", () => {
  it("does not read vendors while the override is for every vendor", async () => {
    answer(() => apiOk(pageOf([vendor(1)], 1, 1)));
    renderWithQuery(<RequirementVisibilityAccess requirementId="r1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Add an override" }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(queriesTo(api.GET, "/vendors")).toHaveLength(0);
  });

  it("reads the first small page of active vendors with no search term", async () => {
    answer(() => apiOk(pageOf([vendor(1)], 1, 1)));
    await openVendorPicker();
    await screen.findByRole("button", { name: /Deepa Vendor 1/ });
    expect(queriesTo(api.GET, "/vendors")[0]).toEqual({ q: undefined, status: "ACTIVE", page: 1, pageSize: 8 });
  });

  it("searches on the server with q from page 1, still active only", async () => {
    answer((q) => apiOk(q.q ? pageOf([vendor(42)], 1, 1) : pageOf(vendors(1, 8), 1, 20)));
    await openVendorPicker();
    await screen.findByRole("button", { name: /Deepa Vendor 1(?!\d)/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa Vendor 42/ });
    expect(queriesTo(api.GET, "/vendors").at(-1)).toEqual({ q: "deepa 42", status: "ACTIVE", page: 1, pageSize: 8 });
  });

  it("appends the next page on Show more and stops at the last page", async () => {
    answer((q) => apiOk(q.page === 2 ? pageOf(vendors(9, 10), 2, 10) : pageOf(vendors(1, 8), 1, 10)));
    await openVendorPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa Vendor 10/ });
    expect(queriesTo(api.GET, "/vendors")[1]).toEqual({ q: undefined, status: "ACTIVE", page: 2, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("keeps the chosen vendor named when a search hides it", async () => {
    answer((q) => apiOk(q.q ? pageOf([vendor(42)], 1, 1) : pageOf([vendor(1)], 1, 1)));
    await openVendorPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Vendor 1/ }));
    openPickers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa Vendor 42/ });
    expect(pickerText()).toContain("Deepa Vendor 1");
  });

  it("says no vendor matches on an empty page", async () => {
    answer(() => apiOk(pageOf([], 1, 0)));
    await openVendorPicker();
    expect(await screen.findByText("No active vendor matches.")).toBeTruthy();
  });

  it("shows the API's sentence when the vendor list fails", async () => {
    answer(() => apiRefused(403, "You can't list vendors."));
    await openVendorPicker();
    expect(await screen.findByText("You can't list vendors.")).toBeTruthy();
  });
});
