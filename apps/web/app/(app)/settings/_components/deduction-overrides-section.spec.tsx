// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { DeductionOverridesSection } from "./deduction-overrides-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const hooks = vi.hoisted(() => ({
  overrides: { useDeductionOverrides: vi.fn(), useDeductionOverrideChanges: vi.fn(), useCreateDeductionOverride: vi.fn(), useUpdateDeductionOverride: vi.fn(), useArchiveDeductionOverride: vi.fn() },
  deductions: { useDeductionComponents: vi.fn() },
  api: { GET: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./deduction-override-queries", () => hooks.overrides);
vi.mock("./deduction-queries", () => hooks.deductions);
vi.mock("@/lib/api/client", () => ({ api: hooks.api }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast }));

let create: Mutation;
let update: Mutation;
let archive: Mutation;

const override = (over: Record<string, unknown> = {}) => ({
  id: "o1",
  user: { id: "u1", name: "Deepa Recruiter" },
  component: { id: "c1", name: "Provident fund" },
  exempt: true,
  kind: null,
  value: null,
  capPaise: null,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });

function setup(list: unknown = page([override()]), changes: unknown = page([])) {
  create = mut();
  update = mut();
  archive = mut();
  hooks.overrides.useDeductionOverrides.mockReturnValue(list);
  hooks.overrides.useDeductionOverrideChanges.mockReturnValue(changes);
  hooks.overrides.useCreateDeductionOverride.mockReturnValue(create);
  hooks.overrides.useUpdateDeductionOverride.mockReturnValue(update);
  hooks.overrides.useArchiveDeductionOverride.mockReturnValue(archive);
  hooks.deductions.useDeductionComponents.mockReturnValue({ data: { items: [{ id: "c1", name: "Provident fund" }, { id: "c2", name: "Professional tax" }] }, isPending: false });
  hooks.api.GET.mockResolvedValue({ data: { items: [{ id: "u1", name: "Deepa Recruiter", email: "deepa@example.com" }] }, error: undefined, response: { ok: true, status: 200 } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DeductionOverridesSection />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("DeductionOverridesSection list", () => {
  it("says Exempt for an exemption and the rate for a different one", () => {
    setup(page([override(), override({ id: "o2", user: { id: "u2", name: "Deepa Intern" }, exempt: false, kind: "PERCENT_OF_GROSS", value: 600, capPaise: 90000 }), override({ id: "o3", user: { id: "u3", name: "Deepa TL" }, exempt: false, kind: "FLAT_PAISE", value: 10000 })]));
    expect(screen.getByText("Exempt")).toBeTruthy();
    expect(screen.getByText(/6% of gross pay, at most ₹900 a month/)).toBeTruthy();
    expect(screen.getByText("₹100 a month")).toBeTruthy();
  });

  it("treats an override with no rate as exempt", () => {
    setup(page([override({ exempt: false, kind: null, value: null })]));
    expect(screen.getByText("Exempt")).toBeTruthy();
  });

  it("shows an empty state, a loading placeholder and a load error with retry", async () => {
    setup(page([], { total: 0 }));
    expect(screen.getByText("No exceptions")).toBeTruthy();
    cleanup();
    setup({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ data: undefined, error: new ApiError(500, ["Overrides failed."]), isPending: false, refetch });
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("pages the list", async () => {
    const user = setup(page([override()], { total: 25 }));
    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(hooks.overrides.useDeductionOverrides).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("Removing an exception", () => {
  it("confirms, removes and toasts", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Remove exception for Deepa Recruiter" }));
    expect(screen.getByText("Remove this exception?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    expect(archive.mutate).toHaveBeenCalledWith("o1", expect.anything());
    archive.mutate.mock.calls[0][1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Exception removed.");
  });

  it("toasts the API's refusal", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Remove exception for Deepa Recruiter" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    archive.mutate.mock.calls[0][1].onError(new ApiError(403, ["Owner only."]));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
  });
});

describe("Change log", () => {
  const change = (over: Record<string, unknown>) => ({
    id: "l1",
    action: "UPDATED",
    user: { name: "Deepa Recruiter" },
    component: { name: "Provident fund" },
    from: override(),
    to: override({ exempt: false, kind: "FLAT_PAISE", value: 5000 }),
    changedBy: { name: "Deepa Owner" },
    createdAt: "2026-11-01T19:00:00.000Z",
    ...over,
  });

  it("shows before and after for an update, the new terms for an add, and who and when in India time", () => {
    setup(page([override()]), page([change({}), change({ id: "l2", action: "CREATED", from: null })]));
    expect(screen.getByText("Exempt → ₹50 a month")).toBeTruthy();
    expect(screen.getByText("Added")).toBeTruthy();
    expect(screen.getAllByText(/Deepa Owner · 2 Nov 2026/).length).toBe(2);
  });

  it("shows an empty line, a load error, and a pager past one page", async () => {
    setup(page([override()]), page([], { total: 0 }));
    expect(screen.getByText(/No changes yet/)).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup(page([override()]), { data: undefined, error: new ApiError(500, ["Log failed."]), isPending: false, refetch });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup(page([override()]), page([change({})], { total: 25 }));
    await paged.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(hooks.overrides.useDeductionOverrideChanges).toHaveBeenLastCalledWith(2, expect.any(Number));
    cleanup();
    setup(page([override()]), { data: undefined, error: null, isPending: true, refetch: vi.fn() });
  });
});

describe("Add exception", () => {
  it("asks for a person and a deduction before sending anything", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add exception/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Choose a person.")).toBeTruthy();
    expect(screen.getByText("Choose a deduction.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("exempts a chosen person from a chosen deduction", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add exception/ }));
    await user.click(await screen.findByRole("button", { name: /Deepa Recruiter/ }));
    await user.click(screen.getByRole("combobox", { name: /Deduction/ }));
    await user.click(await screen.findByRole("option", { name: "Professional tax" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = create.mutate.mock.calls[0];
    expect(call[0]).toEqual({ userId: "u1", componentId: "c2", exempt: true });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Exception added.");
  });

  it("searches people as the Owner types", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add exception/ }));
    await user.type(screen.getByRole("searchbox", { name: /^Person/ }), "deepa");
    await waitFor(() => expect(hooks.api.GET).toHaveBeenCalledWith("/employees", { params: { query: { q: "deepa", pageSize: 6 } } }));
  });

  it("sends a different percentage rate with a cap in paise", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add exception/ }));
    await user.click(await screen.findByRole("button", { name: /Deepa Recruiter/ }));
    await user.click(screen.getByRole("combobox", { name: /Deduction/ }));
    await user.click(await screen.findByRole("option", { name: "Provident fund" }));
    await user.click(screen.getByRole("combobox", { name: /For this person/ }));
    await user.click(await screen.findByRole("option", { name: "A different rate" }));
    await user.type(screen.getByLabelText(/Percentage of gross pay/), "6");
    await user.type(screen.getByLabelText(/Most per month/), "900");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0]).toEqual({ userId: "u1", componentId: "c1", exempt: false, kind: "PERCENT_OF_GROSS", value: 600, capPaise: 90000 });
  });

  it("refuses a missing percentage and a zero cap with the field's sentence", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add exception/ }));
    await user.click(await screen.findByRole("button", { name: /Deepa Recruiter/ }));
    await user.click(screen.getByRole("combobox", { name: /Deduction/ }));
    await user.click(await screen.findByRole("option", { name: "Provident fund" }));
    await user.click(screen.getByRole("combobox", { name: /For this person/ }));
    await user.click(await screen.findByRole("option", { name: "A different rate" }));
    await user.type(screen.getByLabelText(/Most per month/), "0");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/Enter a percentage above 0, up to 100/)).toBeTruthy();
    expect(screen.getByText(/or leave it empty for no cap/)).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("sends a flat amount in paise and no cap", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add exception/ }));
    await user.click(await screen.findByRole("button", { name: /Deepa Recruiter/ }));
    await user.click(screen.getByRole("combobox", { name: /Deduction/ }));
    await user.click(await screen.findByRole("option", { name: "Provident fund" }));
    await user.click(screen.getByRole("combobox", { name: /For this person/ }));
    await user.click(await screen.findByRole("option", { name: "A different rate" }));
    await user.click(screen.getByRole("combobox", { name: /How it is worked out/ }));
    await user.click(await screen.findByRole("option", { name: "Flat amount" }));
    expect(screen.queryByLabelText(/Most per month/)).toBeNull();
    await user.type(screen.getByLabelText(/Amount each month/), "abc");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter an amount in rupees above 0.")).toBeTruthy();
    await user.clear(screen.getByLabelText(/Amount each month/));
    await user.type(screen.getByLabelText(/Amount each month/), "100");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(create.mutate.mock.calls[0][0]).toEqual({ userId: "u1", componentId: "c1", exempt: false, kind: "FLAT_PAISE", value: 10000, capPaise: null });
  });

  it("shows the API's sentence and a saving label, and Cancel closes", async () => {
    const user = setup();
    create.error = new ApiError(409, ["An exception already exists for this person."]);
    create.isPending = true;
    await user.click(screen.getByRole("button", { name: /Add exception/ }));
    expect(screen.getByText("An exception already exists for this person.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Edit exception", () => {
  it("shows who and which deduction, no pickers, and saves an exemption by id", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit exception for Deepa Recruiter" }));
    expect(screen.getByText(/Deepa Recruiter and Provident fund/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Person/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const call = update.mutate.mock.calls[0];
    expect(call[0]).toEqual({ id: "o1", body: { exempt: true } });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Exception saved.");
  });

  it("prefills a percentage rate and cap from the stored paise and basis points", async () => {
    const user = setup(page([override({ exempt: false, kind: "PERCENT_OF_GROSS", value: 650, capPaise: 90000 })]));
    await user.click(screen.getByRole("button", { name: "Edit exception for Deepa Recruiter" }));
    expect((screen.getByLabelText(/Percentage of gross pay/) as HTMLInputElement).value).toBe("6.5");
    expect((screen.getByLabelText(/Most per month/) as HTMLInputElement).value).toBe("900");
  });

  it("prefills a flat amount in rupees", async () => {
    const user = setup(page([override({ exempt: false, kind: "FLAT_PAISE", value: 15000 })]));
    await user.click(screen.getByRole("button", { name: "Edit exception for Deepa Recruiter" }));
    expect((screen.getByLabelText(/Amount each month/) as HTMLInputElement).value).toBe("150");
  });
});
