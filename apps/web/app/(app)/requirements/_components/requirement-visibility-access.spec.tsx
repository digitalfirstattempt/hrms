// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RequirementVisibilityAccess } from "./requirement-visibility-access";

const queries = vi.hoisted(() => ({
  useJobVisibility: vi.fn(),
  useVisibilityOverride: vi.fn(),
  useVendorOptions: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("sonner", () => ({ toast }));

const set = { mutate: vi.fn(), isPending: false, error: null as Error | null };
const clear = { mutate: vi.fn(), reset: vi.fn(), isPending: false, error: null as Error | null };
type Cbs = { onSuccess?: () => void };

const override = (over: Record<string, unknown> = {}) => ({
  vendorId: "v1",
  vendorName: "Deepa Staffing",
  vendorCode: 4,
  mode: "FORCE_VISIBLE",
  reason: "Client asked for them first.",
  setByName: "Deepa Owner",
  setAt: "2026-11-06T10:00:00.000Z",
  ...over,
});

type Over = {
  data?: Record<string, unknown>;
  loading?: boolean;
  error?: unknown;
  setError?: Error;
  clearError?: Error;
  vendors?: { data?: { items: { id: string; name: string; code: number }[] }; isPending?: boolean; error?: Error | null };
};

function setup(over: Over = {}) {
  queries.useJobVisibility.mockReturnValue({
    data: over.loading || over.error ? undefined : {
      rule: { enabled: true, headStartHours: 24 },
      standardFromAt: "2026-11-07T10:00:00.000Z",
      jobOverride: null,
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      ...over.data,
    },
    isPending: over.loading ?? false,
    error: over.error ?? null,
  });
  set.error = over.setError ?? null;
  clear.error = over.clearError ?? null;
  queries.useVisibilityOverride.mockReturnValue({ set, clear });
  queries.useVendorOptions.mockReturnValue({
    data: { items: [{ id: "v7", name: "Deepa Talent", code: 9 }] },
    isPending: false,
    error: null,
    ...over.vendors,
  });
  render(<RequirementVisibilityAccess requirementId="r1" />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  set.mutate.mockReset();
  clear.mutate.mockReset();
  clear.reset.mockReset();
  toast.success.mockReset();
});
afterEach(cleanup);

describe("Priority access summary", () => {
  it("shows a loading skeleton", () => {
    setup({ loading: true });
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("shows the API's message on a failure", () => {
    setup({ error: new ApiError(403, ["Not your client."]) });
    expect(screen.getByText("Not your client.")).toBeTruthy();
  });

  it("explains when priority vendors see it now and others later", () => {
    setup();
    expect(screen.getByText(/Priority vendors see this job now\. Other vendors see it from .* \(24 hours after it was published\)/)).toBeTruthy();
  });

  it("explains an enabled rule with no head-start window", () => {
    setup({ data: { standardFromAt: null } });
    expect(screen.getByText(/This job has no head-start window, so every vendor sees it/)).toBeTruthy();
  });

  it("explains a rule that is off", () => {
    setup({ data: { rule: { enabled: false, headStartHours: 0 } } });
    expect(screen.getByText(/Priority access is off, so every active vendor sees this job/)).toBeTruthy();
  });

  it("lists the job-wide override and vendor overrides with who set them", () => {
    setup({
      data: {
        jobOverride: override({ vendorId: null, vendorName: null, vendorCode: null, mode: "HOLD", reason: "Waiting on the client." }),
        items: [override()],
        total: 1,
      },
    });
    expect(screen.getByText("Every vendor: Hold back")).toBeTruthy();
    expect(screen.getByText("Waiting on the client.")).toBeTruthy();
    expect(screen.getByText("Deepa Staffing (VEN-0004): Show now")).toBeTruthy();
    expect(screen.getByText("Client asked for them first.")).toBeTruthy();
    expect(screen.getAllByText(/Deepa Owner,/).length).toBe(2);
    expect(screen.getByText(/Showing 1–1 of 1/)).toBeTruthy();
  });

  it("shows no pager when there are no vendor overrides", () => {
    setup();
    expect(screen.queryByText(/Showing/)).toBeNull();
  });

  it("pages the vendor overrides", async () => {
    const user = setup({ data: { items: [override()], total: 25 } });
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(queries.useJobVisibility).toHaveBeenLastCalledWith("r1", 2, true);
  });

  it("goes back to the last page when the page is past the end", () => {
    // A response for page 3 with no rows and 15 rows in total: the last page is 2.
    setup({ data: { items: [], total: 15, page: 3, pageSize: 10 } });
    expect(queries.useJobVisibility).toHaveBeenLastCalledWith("r1", 2, true);
  });
});

describe("Clearing an override", () => {
  it("asks why, then clears a vendor override with the trimmed reason", async () => {
    clear.mutate.mockImplementation((_body: unknown, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ data: { items: [override()], total: 1 } });
    await user.click(screen.getByRole("button", { name: "Clear override for Deepa Staffing (VEN-0004)" }));
    expect(clear.reset).toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Clear override" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await user.type(screen.getByLabelText(/Why does the override for Deepa Staffing end\?/), "  Client changed mind.  ");
    await user.click(confirm);
    expect(clear.mutate.mock.calls[0]?.[0]).toEqual({ vendorId: "v1", reason: "Client changed mind." });
    expect(toast.success).toHaveBeenCalledWith("Override cleared.");
    expect(screen.queryByLabelText(/Why does the override/)).toBeNull();
  });

  it("clears the job-wide override without a vendor id", async () => {
    const user = setup({ data: { jobOverride: override({ vendorId: null, vendorName: null, vendorCode: null }) } });
    await user.click(screen.getByRole("button", { name: "Clear override for Every vendor" }));
    await user.type(screen.getByLabelText(/Why does the override for every vendor end\?/), "Done.");
    await user.click(screen.getByRole("button", { name: "Clear override" }));
    expect(clear.mutate.mock.calls[0]?.[0]).toEqual({ vendorId: undefined, reason: "Done." });
  });

  it("falls back to this vendor when the vendor has no name", async () => {
    const user = setup({ data: { items: [override({ vendorName: null })], total: 1 } });
    await user.click(screen.getByRole("button", { name: /Clear override for/ }));
    expect(screen.getByLabelText(/Why does the override for this vendor end\?/)).toBeTruthy();
  });

  it("does not clear on a blank reason", async () => {
    const user = setup({ data: { items: [override()], total: 1 } });
    await user.click(screen.getByRole("button", { name: /Clear override for/ }));
    await user.type(screen.getByLabelText(/Why does the override/), "   ");
    await user.keyboard("{Enter}");
    expect(clear.mutate).not.toHaveBeenCalled();
  });

  it("shows the API's error and can be cancelled", async () => {
    const user = setup({ data: { items: [override()], total: 1 }, clearError: new ApiError(409, ["Already cleared."]) });
    await user.click(screen.getByRole("button", { name: /Clear override for/ }));
    expect(screen.getByText("Already cleared.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText(/Why does the override/)).toBeNull();
  });
});

describe("Adding an override", () => {
  it("saves a job-wide override, replacing the current one", async () => {
    set.mutate.mockImplementation((_body: unknown, cbs: Cbs) => cbs.onSuccess?.());
    const user = setup({ data: { jobOverride: override({ vendorId: null, vendorName: null, vendorCode: null }) } });
    await user.click(screen.getByRole("button", { name: "Add an override" }));
    await user.click(screen.getByRole("combobox", { name: /Applies to/ }));
    expect(await screen.findByRole("option", { name: "Every vendor (replaces the current one)" })).toBeTruthy();
    await user.keyboard("{Escape}");
    const save = screen.getByRole("button", { name: "Save override" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.type(screen.getByLabelText(/^Reason/), "  Client is in a hurry.  ");
    await user.click(save);
    expect(set.mutate.mock.calls[0]?.[0]).toEqual({ vendorId: undefined, mode: "FORCE_VISIBLE", reason: "Client is in a hurry." });
    expect(toast.success).toHaveBeenCalledWith("Override saved.");
    expect(screen.queryByRole("button", { name: "Save override" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add an override" })).toBeTruthy();
  });

  it("holds a job back for one chosen vendor", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add an override" }));
    await user.click(screen.getByRole("combobox", { name: /Applies to/ }));
    await user.click(await screen.findByRole("option", { name: "One vendor" }));
    await user.click(screen.getByRole("combobox", { name: /What happens/ }));
    await user.click(await screen.findByRole("option", { name: "Hold back" }));
    await user.type(screen.getByLabelText(/^Reason/), "Slow responses.");
    const save = screen.getByRole("button", { name: "Save override" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: /Deepa Talent/ }));
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(set.mutate.mock.calls[0]?.[0]).toEqual({ vendorId: "v7", mode: "HOLD", reason: "Slow responses." });
  });

  it("forgets the chosen vendor when the target goes back to every vendor", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add an override" }));
    await user.click(screen.getByRole("combobox", { name: /Applies to/ }));
    await user.click(await screen.findByRole("option", { name: "One vendor" }));
    await user.click(screen.getByRole("button", { name: /Deepa Talent/ }));
    await user.click(screen.getByRole("combobox", { name: /Applies to/ }));
    await user.click(await screen.findByRole("option", { name: "Every vendor" }));
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("does not save when submitted without a reason", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Add an override" }));
    await user.click(screen.getByLabelText(/^Reason/));
    await user.keyboard("{Enter}");
    expect(set.mutate).not.toHaveBeenCalled();
  });

  it("explains when no active vendor matches and when vendors fail to load", async () => {
    const user = setup({ vendors: { data: { items: [] } } });
    await user.click(screen.getByRole("button", { name: "Add an override" }));
    await user.click(screen.getByRole("combobox", { name: /Applies to/ }));
    await user.click(await screen.findByRole("option", { name: "One vendor" }));
    expect(screen.getByText("No active vendor matches.")).toBeTruthy();
    cleanup();
    const user2 = setup({ vendors: { data: undefined, error: new ApiError(500, ["Vendors are down."]) } });
    await user2.click(screen.getByRole("button", { name: "Add an override" }));
    await user2.click(screen.getByRole("combobox", { name: /Applies to/ }));
    await user2.click(await screen.findByRole("option", { name: "One vendor" }));
    expect(screen.getByText("Vendors are down.")).toBeTruthy();
  });

  it("shows the API's error and can be cancelled", async () => {
    const user = setup({ setError: new ApiError(403, ["Not your client."]) });
    await user.click(screen.getByRole("button", { name: "Add an override" }));
    expect(screen.getByText("Not your client.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Save override" })).toBeNull();
  });
});
