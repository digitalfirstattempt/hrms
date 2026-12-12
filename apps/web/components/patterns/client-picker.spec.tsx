// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { openPickers, pickerText } from "@/lib/testing/paged-picker";
import { ClientPicker } from "./client-picker";
import type { PickerOption } from "./option-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const refused = (statusCode: number, message: string) => ({ data: undefined, error: { statusCode, message }, response: { ok: false, status: statusCode } });
const client = (n: number) => ({ id: `c${n}`, name: `Deepa Client ${n}`, industry: "Retail", city: "Pune", feeCtcBasis: null });
const page = (pageNo: number, total: number, ids: number[]) => ({ items: ids.map(client), page: pageNo, pageSize: 8, total });

function renderPicker(selected: PickerOption | null = null) {
  const onSelect = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ClientPicker selected={selected} onSelect={onSelect} />
    </QueryClientProvider>,
  );
  openPickers();
  return { onSelect };
}

const query = (call: number) => (api.GET.mock.calls[call]?.[1] as { params: { query: Record<string, unknown> } }).params.query;

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});

afterEach(() => cleanup());

describe("ClientPicker", () => {
  it("reads the first small page of active, approved clients with no search term", async () => {
    api.GET.mockResolvedValue(ok(page(1, 2, [1, 2])));
    renderPicker();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    expect(api.GET).toHaveBeenCalledWith("/clients", {
      params: { query: { q: undefined, status: "ACTIVE", approvalStatus: "APPROVED", page: 1, pageSize: 8 } },
    });
    expect(screen.getAllByText("Retail · Pune", { selector: "span" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("searches on the server: the settled text goes out as q from page 1", async () => {
    api.GET.mockResolvedValueOnce(ok(page(1, 20, [1, 2, 3, 4, 5, 6, 7, 8]))).mockResolvedValue(ok(page(1, 1, [42])));
    renderPicker();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " deepa 42 " } });
    await screen.findByRole("button", { name: /Deepa Client 42/ });
    expect(query(1)).toEqual({ q: "deepa 42", status: "ACTIVE", approvalStatus: "APPROVED", page: 1, pageSize: 8 });
    expect(screen.queryByRole("button", { name: /Deepa Client 1(?!\d)/ })).toBeNull();
  });

  it("appends the next page on Show more and stops at the last page", async () => {
    api.GET.mockResolvedValueOnce(ok(page(1, 10, [1, 2, 3, 4, 5, 6, 7, 8]))).mockResolvedValueOnce(ok(page(2, 10, [9, 10])));
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa Client 10/ });
    expect(query(1)).toMatchObject({ page: 2, pageSize: 8 });
    expect(screen.getByRole("button", { name: /Deepa Client 1(?!\d)/ })).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("names the chosen client when no loaded page holds it", async () => {
    api.GET.mockResolvedValue(ok(page(1, 300, [1, 2])));
    renderPicker({ id: "c250", title: "Deepa Client 250", detail: "Retail · Pune" });
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    expect(pickerText()).toContain("Deepa Client 250");
  });

  it("passes the chosen client with its fee basis", async () => {
    api.GET.mockResolvedValue(ok({ ...page(1, 1, []), items: [{ ...client(1), feeCtcBasis: "TAKE_HOME" }] }));
    const { onSelect } = renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Client 1/ }));
    expect(onSelect).toHaveBeenCalledWith({ id: "c1", title: "Deepa Client 1", detail: "Retail · Pune", feeCtcBasis: "TAKE_HOME" });
  });

  it("falls back to 'Active client' when a client has no industry or city", async () => {
    api.GET.mockResolvedValue(ok({ ...page(1, 1, []), items: [{ ...client(1), industry: null, city: null }] }));
    renderPicker();
    expect(await screen.findByText("Active client")).toBeTruthy();
  });

  it("says there are no clients yet when the unfiltered list is empty", async () => {
    api.GET.mockResolvedValue(ok(page(1, 0, [])));
    renderPicker();
    expect(await screen.findByText("There are no active clients yet. Add a client first.")).toBeTruthy();
  });

  it("says nothing matches when a search finds no client", async () => {
    api.GET.mockResolvedValueOnce(ok(page(1, 1, [1]))).mockResolvedValue(ok(page(1, 0, [])));
    renderPicker();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("No active client matches.")).toBeTruthy();
  });

  it("shows the API's sentence when the list fails", async () => {
    api.GET.mockResolvedValue(refused(403, "You can't list clients."));
    renderPicker();
    expect(await screen.findByText("You can't list clients.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("list")).toBeNull());
  });
});

describe("ClientPicker with source requirements (T-2459)", () => {
  function renderFromRequirements() {
    const onSelect = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ClientPicker source="requirements" selected={null} onSelect={onSelect} />
      </QueryClientProvider>,
    );
    openPickers();
    return { onSelect };
  }
  const option = (n: number) => ({ id: `c${n}`, name: `Deepa Client ${n}` });
  const optionPage = (pageNo: number, total: number, ids: number[]) => ({ items: ids.map(option), page: pageNo, pageSize: 8, total });

  it("reads the clients of the caller's open requirements, never GET /clients", async () => {
    api.GET.mockResolvedValue(ok(optionPage(1, 1, [1])));
    renderFromRequirements();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    expect(api.GET).toHaveBeenCalledWith("/requirements/client-options", { params: { query: { q: undefined, page: 1, pageSize: 8 } } });
    expect(api.GET.mock.calls.some(([path]) => path === "/clients")).toBe(false);
    expect(screen.getByText("Has open requirements", { selector: "span" })).toBeTruthy();
  });

  it("searches by name and pages on Show more", async () => {
    api.GET.mockResolvedValueOnce(ok(optionPage(1, 10, [1, 2, 3, 4, 5, 6, 7, 8]))).mockResolvedValueOnce(ok(optionPage(2, 10, [9, 10])));
    renderFromRequirements();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa Client 10/ });
    expect(query(1)).toEqual({ q: undefined, page: 2, pageSize: 8 });
    api.GET.mockResolvedValue(ok(optionPage(1, 1, [42])));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: " deepa " } });
    await screen.findByRole("button", { name: /Deepa Client 42/ });
    expect(query(2)).toEqual({ q: "deepa", page: 1, pageSize: 8 });
  });

  it("passes the chosen client by id and name", async () => {
    api.GET.mockResolvedValue(ok(optionPage(1, 1, [1])));
    const { onSelect } = renderFromRequirements();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Client 1/ }));
    expect(onSelect).toHaveBeenCalledWith({ id: "c1", title: "Deepa Client 1", detail: "Has open requirements" });
  });

  it("says the caller has no open requirements when the list is empty", async () => {
    api.GET.mockResolvedValue(ok(optionPage(1, 0, [])));
    renderFromRequirements();
    expect(await screen.findByText("You have no open requirements yet.")).toBeTruthy();
  });

  it("says nothing matches when a search finds no client", async () => {
    api.GET.mockResolvedValueOnce(ok(optionPage(1, 1, [1]))).mockResolvedValue(ok(optionPage(1, 0, [])));
    renderFromRequirements();
    await screen.findByRole("button", { name: /Deepa Client 1/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("No client of your open requirements matches.")).toBeTruthy();
  });

  it("shows the API's sentence when the list fails", async () => {
    api.GET.mockResolvedValue(refused(403, "You do not have permission to do this."));
    renderFromRequirements();
    expect(await screen.findByText("You do not have permission to do this.")).toBeTruthy();
  });
});
