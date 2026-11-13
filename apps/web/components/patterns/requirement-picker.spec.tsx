// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requirementCode } from "@/lib/codes";
import { RequirementPicker } from "./requirement-picker";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });

beforeEach(() => {
  api.GET.mockReset();
});
afterEach(cleanup);

function setup(selected: { id: string; title: string; detail: string } | null = null) {
  const onSelect = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RequirementPicker selected={selected} onSelect={onSelect} />
    </QueryClientProvider>,
  );
  return { onSelect, user: userEvent.setup() };
}

describe("RequirementPicker", () => {
  it("lists open requirements with their code and client and picks one", async () => {
    api.GET.mockResolvedValue(ok({ items: [{ id: "r1", title: "Accountant", code: 7, client: { name: "Deepa Textiles" } }] }));
    const { onSelect, user } = setup();
    expect(await screen.findByText("Accountant")).toBeTruthy();
    expect(screen.getByText(`${requirementCode(7)} · Deepa Textiles`)).toBeTruthy();
    await user.click(screen.getByText("Accountant"));
    expect(onSelect).toHaveBeenCalledWith({ id: "r1", title: "Accountant", detail: `${requirementCode(7)} · Deepa Textiles` });
    expect(api.GET).toHaveBeenCalledWith("/requirements", { params: { query: { q: undefined, status: "OPEN", pageSize: 8 } } });
  });

  it("searches after the typing settles", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    const { user } = setup();
    await user.type(await screen.findByPlaceholderText("Search title, client or location"), "acc");
    await waitFor(() => expect(api.GET).toHaveBeenLastCalledWith("/requirements", { params: { query: { q: "acc", status: "OPEN", pageSize: 8 } } }));
  });

  it("says when none of the caller's open requirements match", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    setup();
    expect(await screen.findByText("No open requirements of yours match.")).toBeTruthy();
  });

  it("shows a load error", async () => {
    api.GET.mockResolvedValue({ data: undefined, error: { message: "Down" }, response: { ok: false, status: 500 } });
    setup();
    expect(await screen.findByText("Down")).toBeTruthy();
  });

  it("names a chosen requirement the search no longer lists", async () => {
    api.GET.mockResolvedValue(ok({ items: [] }));
    setup({ id: "r9", title: "Cook", detail: "REQ-0009 · Deepa Foods" });
    expect(await screen.findByText("Cook")).toBeTruthy();
    expect(screen.getByText(/Chosen:/)).toBeTruthy();
  });
});
