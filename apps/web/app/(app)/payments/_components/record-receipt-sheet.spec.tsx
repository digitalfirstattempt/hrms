// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, apiRefused, openPickers, pageOf, pickerText, queriesTo, renderWithQuery } from "@/lib/testing/paged-picker";
import { RecordReceiptSheet } from "./record-receipt-sheet";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const client = (n: number, industry: string | null = "Retail", city: string | null = "Pune") => ({ id: `c${n}`, name: `Deepa Client ${n}`, industry, city });
const clients = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => client(from + i));
const matches = () => within(screen.getByRole("list", { name: "Client matches" }));
const renderSheet = () => renderWithQuery(<RecordReceiptSheet open onOpenChange={() => {}} onRecorded={() => {}} />);

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
  api.POST.mockReset();
});
afterEach(() => cleanup());

describe("RecordReceiptSheet client picker", () => {
  it("reads the first small page of clients of any status with no search term", async () => {
    answerGets(api.GET, { "/clients": () => apiOk(pageOf([client(1), client(2, null, null)], 1, 2)) });
    renderSheet();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    expect(queriesTo(api.GET, "/clients")[0]).toEqual({ q: undefined, page: 1, pageSize: 8 });
    expect(screen.getByText("Retail · Pune")).toBeTruthy();
    expect(matches().getByText("Client", { selector: "span" })).toBeTruthy();
  });

  it("searches on the server with q from page 1", async () => {
    answerGets(api.GET, { "/clients": (q) => apiOk(q.q ? pageOf([client(42)], 1, 1) : pageOf(clients(1, 8), 1, 20)) });
    renderSheet();
    await screen.findByRole("button", { name: /Deepa Client 1(?!\d)/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa Client 42/ });
    expect(queriesTo(api.GET, "/clients").at(-1)).toEqual({ q: "deepa 42", page: 1, pageSize: 8 });
  });

  it("appends the next page on Show more and stops at the last page", async () => {
    answerGets(api.GET, { "/clients": (q) => apiOk(q.page === 2 ? pageOf(clients(9, 10), 2, 10) : pageOf(clients(1, 8), 1, 10)) });
    renderSheet();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa Client 10/ });
    expect(queriesTo(api.GET, "/clients")[1]).toEqual({ q: undefined, page: 2, pageSize: 8 });
    expect(matches().getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("keeps the chosen client named when a search hides it", async () => {
    answerGets(api.GET, { "/clients": (q) => apiOk(q.q ? pageOf([client(42)], 1, 1) : pageOf([client(1)], 1, 1)) });
    renderSheet();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Client 1/ }));
    openPickers();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "deepa 42" } });
    await screen.findByRole("button", { name: /Deepa Client 42/ });
    expect(pickerText()).toContain("Deepa Client 1");
  });

  it("asks for the client when none is chosen on save", async () => {
    answerGets(api.GET, { "/clients": () => apiOk(pageOf([client(1)], 1, 1)) });
    renderSheet();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    fireEvent.change(screen.getByLabelText(/Amount received/), { target: { value: "5000" } });
    // The open client drop-down hides the rest of the sheet from the accessibility tree.
    fireEvent.click(screen.getByRole("button", { name: "Record receipt", hidden: true }));
    expect(await screen.findByText("Choose the client who paid.")).toBeTruthy();
    expect(api.POST).not.toHaveBeenCalled();
  });

  it("says there are no clients yet on an empty list, and nothing matches on an empty search", async () => {
    answerGets(api.GET, { "/clients": () => apiOk(pageOf([], 1, 0)) });
    renderSheet();
    expect(await screen.findByText("There are no clients yet.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("No client matches.")).toBeTruthy();
  });

  it("shows the API's sentence when the client list fails", async () => {
    answerGets(api.GET, { "/clients": () => apiRefused(403, "You can't list clients.") });
    renderSheet();
    expect(await screen.findByText("You can't list clients.")).toBeTruthy();
  });
});
