// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { openPickers, pickerText } from "@/lib/testing/paged-picker";
import type { PickerOption } from "./option-picker";
import { RequirementPicker } from "./requirement-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const refused = (statusCode: number, message: string) => ({ data: undefined, error: { statusCode, message }, response: { ok: false, status: statusCode } });
const SHIFT = { id: "f1", label: "Shift", type: "CHOICE", options: ["Day"], required: true, position: 0 };
const requirement = (n: number) => ({ id: `r${n}`, title: `Deepa Role ${n}`, code: n, approvalStatus: "APPROVED", client: { name: "Deepa Traders", requiredSubmissionFields: ["PAN"], submissionCustomFields: [SHIFT] } });
const page = (pageNo: number, total: number, ids: number[]) => ({ items: ids.map(requirement), page: pageNo, pageSize: 8, total });

function renderPicker(props: { clientId?: string; selected?: PickerOption | null } = {}) {
  const onSelect = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RequirementPicker selected={props.selected ?? null} onSelect={onSelect} clientId={props.clientId} />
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

describe("RequirementPicker", () => {
  it("reads open requirements one small page at a time, only the client's when given", async () => {
    api.GET.mockResolvedValue(ok(page(1, 1, [1])));
    renderPicker({ clientId: "c1" });
    await screen.findByRole("button", { name: /Deepa Role 1/ });
    expect(api.GET).toHaveBeenCalledWith("/requirements", { params: { query: { q: undefined, status: "OPEN", clientId: "c1", page: 1, pageSize: 8 } } });
  });

  it("sends the settled search as q", async () => {
    api.GET.mockResolvedValueOnce(ok(page(1, 1, [1]))).mockResolvedValue(ok(page(1, 1, [7])));
    renderPicker();
    await screen.findByRole("button", { name: /Deepa Role 1/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "role 7" } });
    await screen.findByRole("button", { name: /Deepa Role 7/ });
    expect(query(1)).toMatchObject({ q: "role 7", page: 1 });
  });

  it("appends the next page on Show more", async () => {
    api.GET.mockResolvedValueOnce(ok(page(1, 9, [1, 2, 3, 4, 5, 6, 7, 8]))).mockResolvedValueOnce(ok(page(2, 9, [9])));
    renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByRole("button", { name: /Deepa Role 9/ });
    expect(query(1)).toMatchObject({ page: 2 });
    expect(screen.getAllByRole("listitem")).toHaveLength(9);
  });

  it("lists a job not approved yet with the reason, and does not let it be chosen by click or Enter (T-2567)", async () => {
    const rows = [{ ...requirement(1), approvalStatus: "PENDING" }, { ...requirement(2), approvalStatus: "NOT_SUBMITTED" }, requirement(3)];
    api.GET.mockResolvedValue(ok({ items: rows, page: 1, pageSize: 8, total: 3 }));
    const { onSelect } = renderPicker();
    const first = await screen.findByRole<HTMLButtonElement>("button", { name: /Deepa Role 1.*Not approved yet/ });
    expect(first.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Deepa Role 2.*Not approved yet/ }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /Deepa Role 3/ }).textContent).not.toContain("Not approved");
    fireEvent.click(first);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "r3" }));
  });

  it("passes the client's required fields with the choice", async () => {
    api.GET.mockResolvedValue(ok(page(1, 1, [1])));
    const { onSelect } = renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Role 1/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "r1", title: "Deepa Role 1", requiredFields: ["PAN"] }));
  });

  it("passes the client's own submission fields with the choice (T-2457)", async () => {
    api.GET.mockResolvedValue(ok(page(1, 1, [1])));
    const { onSelect } = renderPicker();
    fireEvent.click(await screen.findByRole("button", { name: /Deepa Role 1/ }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "r1", clientFields: [SHIFT] }));
  });

  it("names the chosen requirement when no loaded page holds it", async () => {
    api.GET.mockResolvedValue(ok(page(1, 50, [1])));
    renderPicker({ selected: { id: "r40", title: "Deepa Role 40", detail: "REQ-0040 · Deepa Traders" } });
    await screen.findByRole("button", { name: /Deepa Role 1/ });
    expect(pickerText()).toContain("Deepa Role 40");
  });

  it("shows the client-specific empty hint and the general one", async () => {
    api.GET.mockResolvedValue(ok(page(1, 0, [])));
    renderPicker({ clientId: "c1" });
    expect(await screen.findByText("This client has no open requirements of yours that match.")).toBeTruthy();
    cleanup();
    renderPicker();
    expect(await screen.findByText("No open requirements of yours match.")).toBeTruthy();
  });

  it("shows the API's sentence when the list fails", async () => {
    api.GET.mockResolvedValue(refused(500, "The list is unavailable."));
    renderPicker();
    expect(await screen.findByText("The list is unavailable.")).toBeTruthy();
  });
});
