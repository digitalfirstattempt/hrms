// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TaxSection } from "./tax-section";

const hooks = vi.hoisted(() => ({ useTaxConfig: vi.fn(), useTaxPeople: vi.fn(), useTaxChanges: vi.fn(), useSetPersonRegime: vi.fn(), dialog: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./tax-queries", () => hooks);
vi.mock("./tax-rules-dialog", () => ({
  TaxRulesDialog: (props: { open: boolean; regime: string; rules: { configured: boolean } | null; onOpenChange: (o: boolean) => void }) => {
    hooks.dialog(props);
    return props.open ? (
      <div role="dialog" aria-label="rules dialog">
        {props.regime}:{String(props.rules?.configured)}
        <button type="button" onClick={() => props.onOpenChange(false)}>
          close rules
        </button>
      </div>
    ) : null;
  },
}));
vi.mock("@/lib/pagination", () => ({ useClampPage: () => undefined }));
vi.mock("sonner", () => ({ toast }));

const setRegime = { mutate: vi.fn() };
const NEW_RULES = {
  regime: "NEW",
  configured: true,
  standardDeductionPaise: 7500000,
  rebateLimitPaise: 70000000,
  rebateMaxPaise: 2500000,
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: 30000000, rateBasisPoints: 500 },
  ],
};
const OLD_RULES = { regime: "OLD", configured: false, standardDeductionPaise: 0, rebateLimitPaise: 0, rebateMaxPaise: 0, cessBasisPoints: 0, slabs: [] };
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ data: { items, total: items.length, page: 1, pageSize: 10, ...extra }, error: null, isPending: false, refetch: vi.fn() });
const person = { id: "u1", name: "Deepa Recruiter", taxRegime: "NEW" };

function setup(opts: { config?: unknown; people?: unknown; changes?: unknown } = {}) {
  hooks.useTaxConfig.mockReturnValue(opts.config ?? { data: { regimes: [NEW_RULES, OLD_RULES] }, error: null, isPending: false, refetch: vi.fn() });
  hooks.useTaxPeople.mockReturnValue(opts.people ?? page([person]));
  hooks.useTaxChanges.mockReturnValue(opts.changes ?? page([]));
  hooks.useSetPersonRegime.mockReturnValue(setRegime);
  render(<TaxSection />);
  return userEvent.setup();
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("regime cards", () => {
  it("prints a set-up regime's deduction, rebate, cess and slabs in INR", () => {
    setup();
    const card = screen.getByRole("article", { name: "New regime" });
    expect(within(card).getByText("₹75,000")).toBeTruthy();
    expect(within(card).getByText(/Taxable income up to ₹7,00,000, at most ₹25,000/)).toBeTruthy();
    expect(within(card).getByText("4%")).toBeTruthy();
    expect(within(card).getAllByRole("listitem").length).toBe(2);
  });

  it("marks an empty regime Not set up and says it has no TDS", () => {
    setup();
    const card = screen.getByRole("article", { name: "Old regime" });
    expect(within(card).getByText("Not set up")).toBeTruthy();
    expect(within(card).getByText("No TDS for people on this regime.")).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Set up Old regime rules" })).toBeTruthy();
  });

  it("opens the rules dialog for the regime, then closes it", async () => {
    const user = setup();
    await user.click(screen.getByRole("button", { name: "Edit New regime rules" }));
    expect(screen.getByRole("dialog", { name: "rules dialog" }).textContent).toContain("NEW:true");
    await user.click(screen.getByRole("button", { name: "close rules" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Set up Old regime rules" }));
    expect(screen.getByRole("dialog", { name: "rules dialog" }).textContent).toContain("OLD:false");
  });

  it("shows a loading placeholder and a load error with retry", async () => {
    setup({ config: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    const user = setup({ config: { data: undefined, error: new ApiError(500, ["Tax config failed."]), isPending: false, refetch } });
    await user.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
  });
});

describe("each person's regime", () => {
  it("changes a person's regime and toasts it in words", async () => {
    const user = setup();
    await user.click(screen.getByRole("combobox", { name: "Tax regime for Deepa Recruiter" }));
    await user.click(await screen.findByRole("option", { name: "Old regime" }));
    const call = setRegime.mutate.mock.calls[0];
    expect(call[0]).toEqual({ userId: "u1", regime: "OLD" });
    call[1].onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Deepa Recruiter is now on the old regime.");
    call[1].onError(new ApiError(403, ["Owner only."]));
    expect(toast.error).toHaveBeenCalledWith("Owner only.");
  });

  it("searches by name or email and returns to page 1", async () => {
    const user = setup();
    await user.type(screen.getByLabelText("Search people"), "deepa{Enter}");
    expect(hooks.useTaxPeople).toHaveBeenLastCalledWith(1, expect.any(Number), "deepa");
  });

  it("pages, and shows empty, loading and error states", async () => {
    const user = setup({ people: page([person], { total: 25 }) });
    await user.click(screen.getAllByRole("button", { name: /Next/ })[0]);
    expect(hooks.useTaxPeople).toHaveBeenLastCalledWith(2, expect.any(Number), "");
    cleanup();
    setup({ people: page([], { total: 0 }) });
    expect(screen.getByText("No one found")).toBeTruthy();
    cleanup();
    setup({ people: { data: undefined, error: null, isPending: true, refetch: vi.fn() } });
    cleanup();
    const refetch = vi.fn();
    const again = setup({ people: { data: undefined, error: new ApiError(500, ["People failed."]), isPending: false, refetch } });
    await again.click(screen.getAllByRole("button", { name: /Try again/ })[0]);
    expect(refetch).toHaveBeenCalled();
  });
});

describe("change log", () => {
  const base = { id: "l1", changedBy: { name: "Deepa Owner" }, createdAt: "2026-11-01T19:00:00.000Z" };

  it("words a person's regime change from and to, and a first regime as just the new one", () => {
    setup({
      changes: page([
        { ...base, kind: "PERSON_REGIME", user: { name: "Deepa Recruiter" }, fromRegime: "NEW", toRegime: "OLD" },
        { ...base, id: "l2", kind: "PERSON_REGIME", user: { name: "Deepa TL" }, fromRegime: null, toRegime: "NEW" },
      ]),
    });
    expect(screen.getByText("Deepa Recruiter: regime")).toBeTruthy();
    expect(screen.getByText("New regime → Old regime")).toBeTruthy();
    expect(screen.getByText("Deepa TL: regime")).toBeTruthy();
    expect(screen.getAllByText(/Deepa Owner · 2 Nov 2026/).length).toBe(2);
  });

  it("lists every part of a first rules entry, only what moved on an edit, and nothing without rules", () => {
    const rules = { standardDeductionPaise: 7500000, rebateLimitPaise: 0, rebateMaxPaise: 0, cessBasisPoints: 400, slabs: [{ fromPaise: 0, rateBasisPoints: 0 }] };
    setup({
      changes: page([
        { ...base, id: "r1", kind: "RULES", regime: "NEW", fromRules: null, toRules: rules },
        { ...base, id: "r2", kind: "RULES", regime: "OLD", fromRules: rules, toRules: { ...rules, cessBasisPoints: 500 } },
        { ...base, id: "r3", kind: "RULES", regime: null, fromRules: null, toRules: null },
      ]),
    });
    expect(screen.getByText("New regime: rules")).toBeTruthy();
    expect(screen.getByText("Standard deduction: ₹75,000")).toBeTruthy();
    expect(screen.getByText("Cess: 4% → 5%")).toBeTruthy();
    expect(screen.getByText("Tax: rules")).toBeTruthy();
  });

  it("shows empty, loading and error states and pages past one page", async () => {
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
    const paged = setup({ changes: page([{ ...base, kind: "PERSON_REGIME", user: { name: "Deepa" }, fromRegime: null, toRegime: "NEW" }], { total: 25 }) });
    await paged.click(screen.getAllByRole("button", { name: /Next/ }).at(-1) as HTMLElement);
    expect(hooks.useTaxChanges).toHaveBeenLastCalledWith(2, expect.any(Number));
  });
});
