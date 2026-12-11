// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, openPickers, pageOf, pickerText, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { AssignAssetForm } from "./assign-asset-form";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const asset = (n: number, serial: string | null = `SN${n}`) => ({ id: `a${n}`, type: "LAPTOP", tag: `LAP-${n}`, serial });
const assets = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => asset(from + i));
const matches = () => within(screen.getByRole("list", { name: "Asset matches" }));
const renderForm = () => renderWithQuery(<AssignAssetForm employeeId="u1" employeeName="Deepa" onDone={() => {}} />);

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(() => cleanup());

describe("AssignAssetForm asset picker", () => {
  it("reads the first small page of assets nobody holds with no search term", async () => {
    answerGets(api.GET, { "/assets": () => apiOk(pageOf([asset(1), asset(2, null)], 1, 2)) });
    renderForm();
    await screen.findByRole("button", { name: /LAP-1/ });
    expect(queriesTo(api.GET, "/assets")[0]).toEqual({ available: true, q: undefined, page: 1, pageSize: 8 });
    expect(screen.getByText("Serial SN1")).toBeTruthy();
    expect(screen.getByText("No serial number")).toBeTruthy();
  });

  it("searches on the server with q from page 1, still only assets in stock", async () => {
    answerGets(api.GET, { "/assets": (q) => apiOk(q.q ? pageOf([asset(42)], 1, 1) : pageOf(assets(1, 8), 1, 20)) });
    renderForm();
    await screen.findByRole("button", { name: /LAP-1(?!\d)/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lap-42" } });
    await screen.findByRole("button", { name: /LAP-42/ });
    expect(queriesTo(api.GET, "/assets").at(-1)).toEqual({ available: true, q: "lap-42", page: 1, pageSize: 8 });
  });

  it("appends the next page on Show more and stops at the last page", async () => {
    answerGets(api.GET, { "/assets": (q) => apiOk(q.page === 2 ? pageOf(assets(9, 10), 2, 10) : pageOf(assets(1, 8), 1, 10)) });
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /LAP-10/ });
    expect(queriesTo(api.GET, "/assets")[1]).toEqual({ available: true, q: undefined, page: 2, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("keeps the chosen asset named when a search hides it", async () => {
    answerGets(api.GET, { "/assets": (q) => apiOk(q.q ? pageOf([asset(42)], 1, 1) : pageOf([asset(1)], 1, 1)) });
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: /LAP-1/ }));
    openPickers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lap-42" } });
    await screen.findByRole("button", { name: /LAP-42/ });
    expect(pickerText()).toContain("LAP-1");
    expect((screen.getByRole("button", { name: "Assign", hidden: true }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says nothing is in stock on an empty list, and nothing matches on an empty search", async () => {
    answerGets(api.GET, { "/assets": (q) => apiOk(q.q ? pageOf([], 1, 0) : pageOf([], 1, 0)) });
    renderForm();
    expect(await screen.findByText("Nothing is in stock. Add a new asset.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("No asset in stock matches.")).toBeTruthy();
  });

  it("shows the API's sentence when the stock list fails", async () => {
    answerGets(api.GET, { "/assets": () => apiRefused(403, "You can't list assets.") });
    renderForm();
    expect(await screen.findByText("You can't list assets.")).toBeTruthy();
  });
});
