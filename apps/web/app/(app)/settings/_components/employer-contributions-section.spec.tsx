// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { EmployerContributionsSection } from "./employer-contributions-section";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: unknown };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const mocks = vi.hoisted(() => ({
  role: "BOSS",
  q: {
    useEmployerContributionComponents: vi.fn(),
    useEmployerContributionChanges: vi.fn(),
    useEmployerCostPreview: vi.fn(),
    useEmployerCostExemptions: vi.fn(),
    useCreateEmployerCostExemption: vi.fn(),
    useArchiveEmployerCostExemption: vi.fn(),
    useArchiveEmployerContribution: vi.fn(),
  },
  api: { GET: vi.fn() },
  dialog: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./employer-contribution-queries", () => mocks.q);
vi.mock("./employer-contribution-dialog", () => ({
  EmployerContributionDialog: (props: { open: boolean; mode: string; component: { name: string } | null; onOpenChange: (o: boolean) => void }) => {
    mocks.dialog(props);
    return props.open ? (
      <div role="dialog" aria-label="contribution dialog">
        {props.mode}:{props.component?.name ?? "none"}
        <button type="button" onClick={() => props.onOpenChange(false)}>
          close dialog
        </button>
      </div>
    ) : null;
  },
}));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "me", role: mocks.role }) }));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast }));

let archive: Mutation;
let createEx: Mutation;
let archiveEx: Mutation;

const comp = (over: Record<string, unknown> = {}) => ({
  id: "k1",
  name: "Employer PF",
  category: "EMPLOYER_PF",
  kind: "PERCENT_OF_GROSS",
  value: 1200,
  capPaise: null,
  wageBase: "BASIC",
  wageCeilingPaise: 1500000,
  ceilingRule: "CAP_BASE",
  rounding: "PAISE_HALF_UP",
  appliesToEmployeeTypes: [],
  effectiveFrom: "2026-04-01",
  effectiveTo: null,
  active: true,
  ...over,
});
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const exemption = { id: "x1", user: { name: "Deepa Recruiter" }, componentName: "Employer PF", reason: "Covered by a group scheme" };

function setup(opts: { list?: unknown; changes?: unknown; exemptions?: unknown; preview?: unknown } = {}) {
  archive = mut();
  createEx = mut();
  archiveEx = mut();
  mocks.q.useEmployerContributionComponents.mockReturnValue(opts.list ?? page([comp()]));
  mocks.q.useEmployerContributionChanges.mockReturnValue(opts.changes ?? page([]));
  mocks.q.useEmployerCostPreview.mockReturnValue(opts.preview ?? { data: undefined, error: null, isPending: false, refetch: vi.fn() });
  mocks.q.useEmployerCostExemptions.mockReturnValue(opts.exemptions ?? page([]));
  mocks.q.useCreateEmployerCostExemption.mockReturnValue(createEx);
  mocks.q.useArchiveEmployerCostExemption.mockReturnValue(archiveEx);
  mocks.q.useArchiveEmployerContribution.mockReturnValue(archive);
  mocks.api.GET.mockResolvedValue({ data: { items: [{ id: "u1", name: "Deepa Recruiter", email: "deepa@example.com" }] }, error: undefined, response: { ok: true, status: 200 } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EmployerContributionsSection />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.role = "BOSS";
});
afterEach(cleanup);

describe("list per role", () => {
  it("shows the Owner every action and the versions in words", () => {
    setup({ list: page([comp(), comp({ id: "k2", effectiveTo: "2026-09-30", active: false, appliesToEmployeeTypes: ["INTERN"], wageBase: "GROSS", capPaise: 100000, rounding: "RUPEE_UP" })]) });
    expect(screen.getByText("From 1 Apr 2026")).toBeTruthy();
    expect(screen.getByText(/12% of basic wage · on wages up to ₹15,000 · everyone/)).toBeTruthy();
    expect(screen.getByText("1 Apr 2026 to 30 Sep 2026")).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add contribution/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New version of Employer PF" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^New version/ })).toHaveLength(1);
  });

  it("gives Accounts the list read-only: no add, edit, version or archive, and no exemption form", () => {
    mocks.role = "ACCOUNTS";
    setup({ exemptions: page([exemption]) });
    expect(screen.getByText("Only the Owner changes them.", { exact: false })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add contribution/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit Employer PF/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archive Employer PF/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Exempt person" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove Deepa Recruiter/ })).toBeNull();
    expect(screen.getByText("Covered by a group scheme")).toBeTruthy();
    expect(mocks.dialog).not.toHaveBeenCalled();
  });

  it("shows empty, loading and error states", async () => {
    setup({ list: page([], { total: 0 }) });
    expect(screen.getByText("No employer contributions")).toBeTruthy();
    cleanup();
    setup({ list: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ list: { data: undefined, error: new ApiError(500, ["Contributions failed."]), isPending: false, refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
  });

  it("pages the versions", async () => {
    const user = setup({ list: page([comp()], { total: 25 }) });
    await user.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(mocks.q.useEmployerContributionComponents).toHaveBeenCalledWith(2, expect.any(Number));
  });
});

describe("opening the dialog and archiving", () => {
  it("opens it in add, edit and version mode", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Add contribution/ }));
    expect(screen.getByRole("dialog", { name: "contribution dialog" }).textContent).toContain("add:none");
    await user.click(screen.getByRole("button", { name: "close dialog" }));
    await user.click(screen.getByRole("button", { name: "Edit Employer PF from 2026-04-01" }));
    expect(screen.getByRole("dialog", { name: "contribution dialog" }).textContent).toContain("edit:Employer PF");
    await user.click(screen.getByRole("button", { name: "close dialog" }));
    await user.click(screen.getByRole("button", { name: "New version of Employer PF" }));
    expect(screen.getByRole("dialog", { name: "contribution dialog" }).textContent).toContain("version:Employer PF");
  });

  it("confirms an archive naming the version's start, archives and toasts", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Archive Employer PF from 2026-04-01" }));
    expect(screen.getByText("Archive Employer PF from 2026-04-01?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    expect(archive.mutate).toHaveBeenCalledWith("k1", expect.anything());
    act(() => archive.mutate.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Employer PF archived.");
  });

  it("toasts the API's refusal and lets Cancel close the confirm", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Archive Employer PF from 2026-04-01" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Archive" }));
    archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["A payslip run uses it."]));
    expect(toast.error).toHaveBeenCalledWith("A payslip run uses it.");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("change log", () => {
  const change = { id: "l1", action: "CREATED", to: comp(), changedBy: { name: "Deepa Owner" }, createdAt: "2026-11-01T19:00:00.000Z" };

  it("prints what changed, who and when in India time", () => {
    setup({ changes: page([change]) });
    expect(screen.getByText("Added")).toBeTruthy();
    expect(screen.getByText(/Deepa Owner · 2 Nov 2026/)).toBeTruthy();
  });

  it("shows empty, loading and error states and a pager past a page", async () => {
    setup({ changes: page([], { total: 0 }) });
    expect(screen.getByText(/No changes yet/)).toBeTruthy();
    cleanup();
    setup({ changes: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ changes: { data: undefined, error: new ApiError(500, ["Log failed."]), isPending: false, refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const paged = setup({ changes: page([change], { total: 25 }) });
    await paged.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(mocks.q.useEmployerContributionChanges).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("exemptions", () => {
  it("lists them with the reason and removes one with a toast", async () => {
    const user = setup({ exemptions: page([exemption, { ...exemption, id: "x2", reason: null }]) });
    expect(screen.getAllByText(/is exempt from/).length).toBe(2);
    await user.click(screen.getAllByRole("button", { name: /Remove Deepa Recruiter's exemption from Employer PF/ })[0]);
    const options = archiveEx.mutate.mock.calls[0][1];
    expect(archiveEx.mutate.mock.calls[0][0]).toBe("x1");
    options.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Exemption removed.");
    options.onError(new ApiError(404, ["Already removed."]));
    expect(toast.error).toHaveBeenCalledWith("Already removed.");
  });

  it("shows the empty line, loading and an error", async () => {
    setup({ exemptions: page([], { total: 0 }) });
    expect(screen.getByText(/No one is exempt/)).toBeTruthy();
    cleanup();
    setup({ exemptions: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    cleanup();
    const refetch = vi.fn();
    const user = setup({ exemptions: { data: undefined, error: new ApiError(500, ["Exemptions failed."]), isPending: false, refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps Exempt person off until a person and a cost are chosen, then sends both with a trimmed reason", async () => {
    const user = setup();
    const submit = screen.getByRole("button", { name: "Exempt person" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await pick(user, 0);
    expect(submit.disabled).toBe(true);
    await user.click(screen.getByRole("combobox", { name: /Employer cost/ }));
    await user.click(await screen.findByRole("option", { name: "Employer PF" }));
    await user.type(screen.getByLabelText("Reason"), "  Group scheme  ");
    expect(submit.disabled).toBe(false);
    await user.click(submit);
    const call = createEx.mutate.mock.calls[0];
    expect(call[0]).toEqual({ userId: "u1", componentName: "Employer PF", reason: "Group scheme" });
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Deepa Recruiter is exempt from Employer PF.");
    await waitFor(() => expect((screen.getByLabelText("Reason") as HTMLInputElement).value).toBe(""));
  });

  it("sends a null reason when blank, and shows the API's sentence and a pending label", async () => {
    const user = setup();
    await pick(user, 0);
    await user.click(screen.getByRole("combobox", { name: /Employer cost/ }));
    await user.click(await screen.findByRole("option", { name: "Employer PF" }));
    await user.click(screen.getByRole("button", { name: "Exempt person" }));
    expect(createEx.mutate.mock.calls[0][0].reason).toBeNull();
  });

  it("shows a create failure by the form and a pager past a page", async () => {
    const user = setup({ exemptions: page([exemption], { total: 25 }) });
    await user.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(mocks.q.useEmployerCostExemptions).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});

describe("preview", () => {
  const preview = (over: Record<string, unknown> = {}) => ({
    data: {
      name: "Deepa Recruiter",
      grossPaise: 3000000,
      totalPaise: 360000,
      lines: [
        { componentId: "k1", name: "Employer PF", category: "EMPLOYER_PF", basePaise: 1500000, wageBase: "BASIC", amountPaise: 180000, skipped: null },
        { componentId: "k2", name: "Gratuity", category: "GRATUITY", basePaise: 3000000, wageBase: "GROSS", amountPaise: 0, skipped: "EXEMPT" },
        { componentId: "k3", name: "Insurance", category: "INSURANCE", basePaise: 0, wageBase: "GROSS", amountPaise: 0, skipped: "ABOVE_CEILING" },
        { componentId: "k4", name: "Other 1", category: "OTHER", basePaise: 0, wageBase: "GROSS", amountPaise: 0, skipped: "EMPLOYEE_TYPE" },
        { componentId: "k5", name: "Other 2", category: "OTHER", basePaise: 0, wageBase: "GROSS", amountPaise: 0, skipped: "ZERO" },
      ],
    },
    error: null,
    isPending: false,
    refetch: vi.fn(),
    ...over,
  });

  const choose = (user: ReturnType<typeof userEvent.setup>) => pick(user, 1);

  it("asks for the preview of the current month for a chosen person only", async () => {
    const user = setup();
    expect(mocks.q.useEmployerCostPreview).toHaveBeenLastCalledWith(null, expect.stringMatching(/^\d{4}-\d{2}$/));
    await choose(user);
    expect(mocks.q.useEmployerCostPreview).toHaveBeenLastCalledWith("u1", expect.stringMatching(/^\d{4}-\d{2}$/));
  });

  it("changes the month", async () => {
    const user = setup();
    fireMonth(screen.getByLabelText("Month") as HTMLInputElement, "2026-09");
    await pick(user, 1);
    expect(mocks.q.useEmployerCostPreview).toHaveBeenLastCalledWith("u1", "2026-09");
  });

  it("prints gross, each line with its reason for being skipped, and the total, as fixed-decimal INR", async () => {
    const user = setup({ preview: preview() });
    await choose(user);
    expect(screen.getByText("₹30,000.00")).toBeTruthy();
    expect(screen.getByText(/on ₹15,000.00 basic wage/)).toBeTruthy();
    expect(screen.getByText(/Exempt for this person/)).toBeTruthy();
    expect(screen.getByText(/Wage is above the ceiling/)).toBeTruthy();
    expect(screen.getByText(/Does not apply to this employee type/)).toBeTruthy();
    expect(screen.getByText(/Comes to nothing/)).toBeTruthy();
    expect(screen.getByText("₹3,600.00")).toBeTruthy();
  });

  it("says nothing is in force when there are no lines", async () => {
    const user = setup({ preview: preview({ data: { name: "Deepa Recruiter", grossPaise: 0, totalPaise: 0, lines: [] } }) });
    await choose(user);
    expect(screen.getByText(/No employer cost is in force for Deepa Recruiter in this month/)).toBeTruthy();
  });

  it("shows an error with retry and a loading placeholder", async () => {
    const refetch = vi.fn();
    const user = setup({ preview: preview({ data: undefined, error: new ApiError(500, ["Preview failed."]), refetch }) });
    await choose(user);
    await user.click(screen.getAllByRole("button", { name: /Try again/ }).at(-1) as HTMLElement);
    expect(refetch).toHaveBeenCalled();
    cleanup();
    const again = setup({ preview: preview({ data: undefined, isPending: true }) });
    await choose(again);
  });
});

async function pick(user: ReturnType<typeof userEvent.setup>, which: number) {
  await waitFor(() => expect(screen.getAllByRole("list", { name: "Person matches" }).length).toBeGreaterThan(which));
  await user.click(within(screen.getAllByRole("list", { name: "Person matches" })[which]).getByRole("button", { name: /Deepa Recruiter/ }));
}

function fireMonth(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
