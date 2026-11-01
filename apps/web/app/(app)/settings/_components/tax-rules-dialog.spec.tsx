// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TaxRulesDialog } from "./tax-rules-dialog";
import type { TaxRegimeRules } from "./tax-queries";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const save = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, error: null }));
vi.mock("./tax-queries", () => ({ useSaveTaxRules: () => save }));

const RULES: TaxRegimeRules = {
  regime: "OLD",
  configured: true,
  standardDeductionPaise: 5_000_000,
  rebateLimitPaise: 50_000_000,
  rebateMaxPaise: 1_250_000,
  cessBasisPoints: 400,
  slabs: [
    { fromPaise: 0, rateBasisPoints: 0 },
    { fromPaise: 30_000_000, rateBasisPoints: 500 },
  ],
};
const EMPTY: TaxRegimeRules = { regime: "NEW", configured: false, standardDeductionPaise: 0, rebateLimitPaise: 0, rebateMaxPaise: 0, cessBasisPoints: 0, slabs: [] };

function open(regime: "NEW" | "OLD", rules: TaxRegimeRules) {
  render(<TaxRulesDialog open regime={regime} rules={rules} onOpenChange={vi.fn()} />);
}

beforeEach(() => {
  installDomPolyfills();
  save.mutate.mockReset();
});
afterEach(cleanup);

describe("TaxRulesDialog", () => {
  it("opens an entered regime with its values, and saves them unchanged as paise and basis points", async () => {
    const user = userEvent.setup();
    open("OLD", RULES);
    expect((screen.getByLabelText(/Standard deduction/) as HTMLInputElement).value).toBe("50000");
    expect((screen.getByLabelText("Slab 2: income above (₹)") as HTMLInputElement).value).toBe("300000");
    expect((screen.getByLabelText(/Cess \(%\)/) as HTMLInputElement).value).toBe("4");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mutate.mock.calls[0][0]).toEqual({
      regime: "OLD",
      body: {
        standardDeductionPaise: 5_000_000,
        rebateLimitPaise: 50_000_000,
        rebateMaxPaise: 1_250_000,
        cessBasisPoints: 400,
        slabs: RULES.slabs,
      },
    });
  });

  it("starts an empty regime with one slab from ₹0, which cannot be removed or moved", () => {
    open("NEW", EMPTY);
    const first = screen.getByLabelText("Income above (₹)") as HTMLInputElement;
    expect(first.value).toBe("0");
    expect(first.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Remove slab/ })).toBeNull();
  });

  it("adds and removes slabs, and sends the new ones", async () => {
    const user = userEvent.setup();
    open("NEW", EMPTY);
    await user.type(screen.getByLabelText(/Standard deduction/), "75000");
    await user.type(screen.getByLabelText(/Cess \(%\)/), "4");
    await user.clear(screen.getByLabelText("Rate (%)"));
    await user.type(screen.getByLabelText("Rate (%)"), "0");
    await user.click(screen.getByRole("button", { name: /Add slab/ }));
    await user.type(screen.getByLabelText("Slab 2: income above (₹)"), "4,00,000");
    await user.type(screen.getAllByLabelText("Rate (%)")[1] as HTMLElement, "5");
    await user.click(screen.getByRole("button", { name: /Add slab/ }));
    await user.click(screen.getByRole("button", { name: "Remove slab 3" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save.mutate.mock.calls[0][0].body).toMatchObject({
      standardDeductionPaise: 7_500_000,
      cessBasisPoints: 400,
      slabs: [
        { fromPaise: 0, rateBasisPoints: 0 },
        { fromPaise: 40_000_000, rateBasisPoints: 500 },
      ],
    });
  });

  it("refuses a slab that does not start above the one before, a bad rate and a half-entered rebate, and sends nothing", async () => {
    const user = userEvent.setup();
    open("OLD", RULES);
    await user.clear(screen.getByLabelText("Slab 2: income above (₹)"));
    await user.type(screen.getByLabelText("Slab 2: income above (₹)"), "0");
    await user.clear(screen.getAllByLabelText("Rate (%)")[1] as HTMLElement);
    await user.type(screen.getAllByLabelText("Rate (%)")[1] as HTMLElement, "101");
    await user.clear(screen.getByLabelText(/Rebate: at most/));
    await user.type(screen.getByLabelText(/Rebate: at most/), "0");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Start above the slab before.")).toBeTruthy();
    expect(screen.getByText("Enter 0 to 100.")).toBeTruthy();
    expect(screen.getByText("Enter both the income limit and the largest rebate, or 0 for both.")).toBeTruthy();
    expect(save.mutate).not.toHaveBeenCalled();
  });

  it("refuses an empty standard deduction and cess", async () => {
    const user = userEvent.setup();
    open("NEW", EMPTY);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter an amount in rupees, 0 or more.")).toBeTruthy();
    expect(screen.getByText("Enter a percentage from 0 to 100 with at most two decimals.")).toBeTruthy();
    expect(save.mutate).not.toHaveBeenCalled();
  });
});
