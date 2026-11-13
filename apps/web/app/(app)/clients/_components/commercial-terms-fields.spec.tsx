// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Form } from "@/components/patterns/form";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CommercialTermsFields, draftToTerms, useTermsDraft, type TermsDraft, type TermsSeed } from "./commercial-terms-fields";

/** Renders the fields over a live draft and keeps the draft in reach, as the commercial form does. */
function Harness({ seed, error, namePrefix, onDraft }: { seed?: TermsSeed; error?: Error | null; namePrefix?: string; onDraft: (d: TermsDraft) => void }) {
  const draft = useTermsDraft(seed);
  onDraft(draft);
  return (
    <Form error={error ?? null} onSubmit={(e) => e.preventDefault()}>
      <CommercialTermsFields draft={draft} idPrefix="t" namePrefix={namePrefix} />
    </Form>
  );
}

let latest: TermsDraft;
const show = (seed?: TermsSeed, extra: { error?: Error | null; namePrefix?: string } = {}) =>
  render(<Harness seed={seed} {...extra} onDraft={(d) => (latest = d)} />);

const seed = (over: Partial<TermsSeed> = {}): TermsSeed => ({ model: "FLAT", feePaise: null, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [], ...over });

beforeEach(installDomPolyfills);
afterEach(cleanup);

async function chooseModel(user: ReturnType<typeof userEvent.setup>, label: RegExp) {
  await user.click(screen.getByRole("combobox", { name: /^Fee model/ }));
  await user.click(await screen.findByRole("option", { name: label }));
}

describe("useTermsDraft", () => {
  it("starts as a flat fee with one empty slab and one 100% instalment", () => {
    const { result } = renderHook(() => useTermsDraft());
    expect(result.current.model).toBe("FLAT");
    expect(result.current.fee).toBe("");
    expect(result.current.slabs).toEqual([{ upTo: "", kind: "FLAT", value: "" }]);
    expect(result.current.milestones).toEqual([{ label: "On joining", days: "0", share: "100" }]);
  });

  it("starts from the seed's money, rate, base, slabs and instalments as typed text", () => {
    const { result } = renderHook(() =>
      useTermsDraft(
        seed({
          model: "SLAB",
          feePaise: 3500000,
          feeBasisPoints: 833,
          minFeePaise: 4000000,
          feeBase: "GROSS_PAY",
          slabs: [
            { upToCtcPaise: 30000000, flatPaise: 3000000, basisPoints: null },
            { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
          ],
          milestones: [{ label: "After 90 days", afterDays: 90, shareBasisPoints: 5000 }],
        }),
      ),
    );
    expect(result.current.fee).toBe("35000");
    expect(result.current.rate).toBe("8.33");
    expect(result.current.min).toBe("40000");
    expect(result.current.slabs).toEqual([
      { upTo: "300000", kind: "FLAT", value: "30000" },
      { upTo: "", kind: "PERCENT", value: "10" },
    ]);
    expect(result.current.milestones).toEqual([{ label: "After 90 days", days: "90", share: "50" }]);
  });
});

describe("draftToTerms", () => {
  const terms = (over: Partial<TermsSeed>, patch: (d: TermsDraft) => void = () => undefined) => {
    const { result } = renderHook(() => useTermsDraft(seed(over)));
    act(() => patch(result.current));
    return draftToTerms(result.current);
  };

  it("a flat fee carries only the fee", () => {
    expect(terms({ model: "FLAT", feePaise: 3500000 })).toEqual({ model: "FLAT", feePaise: 3500000, feeBasisPoints: null, minFeePaise: null, feeBase: null, slabs: [], milestones: [] });
  });

  it("a flat fee left empty is null", () => {
    expect(terms({ model: "FLAT" })).toMatchObject({ feePaise: null });
  });

  it("a percent fee carries the rate and the minimum", () => {
    expect(terms({ model: "PERCENT_OF_CTC", feeBasisPoints: 833, minFeePaise: 4000000 })).toMatchObject({ feePaise: null, feeBasisPoints: 833, minFeePaise: 4000000 });
  });

  it("a markup fee carries the rate and the base", () => {
    expect(terms({ model: "MARKUP", feeBasisPoints: 1000, feeBase: "GROSS_PAY" })).toMatchObject({ feeBasisPoints: 1000, feeBase: "GROSS_PAY", minFeePaise: null });
  });

  it("a per head fee carries the fee and no rate", () => {
    expect(terms({ model: "PER_HEAD", feePaise: 150000 })).toMatchObject({ feePaise: 150000, feeBasisPoints: null });
  });

  it("slabs carry their limits, flat amounts and percentages", () => {
    const out = terms({
      model: "SLAB",
      minFeePaise: 1000,
      slabs: [
        { upToCtcPaise: 30000000, flatPaise: 3000000, basisPoints: null },
        { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
      ],
    });
    expect(out).toMatchObject({
      model: "SLAB",
      minFeePaise: 1000,
      slabs: [
        { upToCtcPaise: 30000000, flatPaise: 3000000, basisPoints: null },
        { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 },
      ],
    });
  });

  it("milestones carry label, days and share", () => {
    expect(terms({ model: "MILESTONE", milestones: [{ label: " After 90 days ", afterDays: 90, shareBasisPoints: 10000 }] })).toMatchObject({ milestones: [{ label: "After 90 days", afterDays: 90, shareBasisPoints: 10000 }] });
  });

  it("names the first thing that is not a number", () => {
    expect(terms({ model: "FLAT" }, (d) => d.setFee("abc"))).toBe("Enter the fee in rupees, for example 35000.");
    expect(terms({ model: "FLAT" }, (d) => d.setMin("abc"))).toBe("Enter the minimum fee in rupees.");
    expect(terms({ model: "PERCENT_OF_CTC" }, (d) => d.setRate("8.333"))).toBe("Enter the percentage with at most two decimals, for example 8.33.");
  });

  it("refuses a slab or instalment row that is not filled in, but only for the chosen model", () => {
    expect(terms({ model: "SLAB" })).toBe("Fill every slab with a limit in rupees and a fee or percentage.");
    expect(terms({ model: "MILESTONE", milestones: [{ label: "", afterDays: 0, shareBasisPoints: 10000 }] })).toBe("Fill every instalment with a name, days after joining and a share.");
    expect(terms({ model: "MILESTONE" }, (d) => d.setMilestones([{ label: "A", days: "x", share: "100" }]))).toBe("Fill every instalment with a name, days after joining and a share.");
    expect(terms({ model: "FLAT" })).not.toBeTypeOf("string");
  });
});

describe("CommercialTermsFields", () => {
  it("shows a flat fee field with its hint, and no others", () => {
    show();
    expect(screen.getByLabelText(/^Fee per placement/)).toBeTruthy();
    expect(screen.getByText("Leave empty until agreed.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Share of annual CTC/)).toBeNull();
  });

  it("typing a fee updates the draft", async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText(/^Fee per placement/), "35000");
    expect(latest.fee).toBe("35000");
  });

  it("percent of CTC has a rate and a minimum", async () => {
    const user = userEvent.setup();
    show(seed({ model: "PERCENT_OF_CTC" }));
    await user.type(screen.getByLabelText(/^Share of annual CTC/), "8.33");
    await user.type(screen.getByLabelText(/^Minimum fee/), "40000");
    expect(latest.rate).toBe("8.33");
    expect(latest.min).toBe("40000");
  });

  it("a milestone fee says it is split into instalments", () => {
    show(seed({ model: "MILESTONE" }));
    expect(screen.getByText("Split into the instalments below.")).toBeTruthy();
    expect(screen.getByLabelText("Instalment 1 name")).toBeTruthy();
  });

  it("per head and retainer label the monthly fee", () => {
    const a = show(seed({ model: "PER_HEAD" }));
    expect(screen.getByLabelText(/Monthly fee per head/)).toBeTruthy();
    a.unmount();
    show(seed({ model: "RETAINER" }));
    expect(screen.getByLabelText(/Monthly retainer/)).toBeTruthy();
  });

  it("markup and cost plus ask for a rate and a base", async () => {
    const user = userEvent.setup();
    const a = show(seed({ model: "MARKUP" }));
    expect(screen.getByLabelText(/^Markup/)).toBeTruthy();
    expect(screen.getByText("The costs stay on the payroll invoice.")).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: /^Calculated on/ }));
    const options = await screen.findAllByRole("option");
    await user.click(options[0]);
    expect(latest.base).not.toBeNull();
    a.unmount();
    show(seed({ model: "COST_PLUS" }));
    expect(screen.getByLabelText(/^Margin/)).toBeTruthy();
    expect(screen.getByText("The employer cost is also passed through at cost.")).toBeTruthy();
  });

  it("changing the model swaps the fields", async () => {
    const user = userEvent.setup();
    show();
    await chooseModel(user, /Retainer/i);
    expect(latest.model).toBe("RETAINER");
    expect(screen.getByLabelText(/Monthly retainer/)).toBeTruthy();
  });

  it("uses the namePrefix for the API's property path in its sentences", () => {
    show(seed({ model: "FLAT" }), { namePrefix: "terms.", error: new ApiError(400, ["Fee is too high."], undefined, { "terms.feePaise": ["Fee is too high."] }) });
    expect(screen.getByLabelText(/^Fee per placement/).getAttribute("aria-invalid")).toBe("true");
  });
});

describe("CommercialTermsFields slabs", () => {
  const slabSeed = seed({ model: "SLAB", slabs: [{ upToCtcPaise: 30000000, flatPaise: 3000000, basisPoints: null }, { upToCtcPaise: null, flatPaise: null, basisPoints: 1000 }] });

  it("lists each slab with the last one unlimited, and edits a slab", async () => {
    const user = userEvent.setup();
    show(slabSeed);
    expect((screen.getByLabelText("Slab 1 upper limit in rupees") as HTMLInputElement).value).toBe("300000");
    const last = screen.getByLabelText("Slab 2 upper limit in rupees") as HTMLInputElement;
    expect(last.disabled).toBe(true);
    expect(last.placeholder).toBe("No limit");
    await user.clear(screen.getByLabelText("Slab 1 fee"));
    await user.type(screen.getByLabelText("Slab 1 fee"), "25000");
    expect(latest.slabs[0].value).toBe("25000");
  });

  it("switches a slab between flat and percent", async () => {
    const user = userEvent.setup();
    show(slabSeed);
    await user.click(screen.getByRole("combobox", { name: "Slab 1 fee type" }));
    await user.click(await screen.findByRole("option", { name: "% of CTC" }));
    expect(latest.slabs[0].kind).toBe("PERCENT");
    await user.click(screen.getByRole("combobox", { name: "Slab 1 fee type" }));
    await user.click(await screen.findByRole("option", { name: "Flat ₹" }));
    expect(latest.slabs[0].kind).toBe("FLAT");
  });

  it("adds a slab before the unlimited one and removes one", async () => {
    const user = userEvent.setup();
    show(slabSeed);
    await user.click(screen.getByRole("button", { name: /Add slab/ }));
    expect(latest.slabs).toHaveLength(3);
    expect(latest.slabs[1].upTo).toBe("");
    await user.click(screen.getByRole("button", { name: "Remove slab 2" }));
    expect(latest.slabs).toHaveLength(2);
  });

  it("cannot remove the only slab, and stops adding at the limit", async () => {
    const user = userEvent.setup();
    show(seed({ model: "SLAB" }));
    expect((screen.getByRole("button", { name: "Remove slab 1" }) as HTMLButtonElement).disabled).toBe(true);
    for (let i = 0; i < 30; i += 1) {
      const add = screen.getByRole("button", { name: /Add slab/ }) as HTMLButtonElement;
      if (add.disabled) break;
      await user.click(add);
    }
    expect((screen.getByRole("button", { name: /Add slab/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's sentence for the slab list under the rows", () => {
    show(slabSeed, { error: new ApiError(400, ["Slabs must rise."], undefined, { slabs: ["Slabs must rise."] }) });
    expect(screen.getAllByText("Slabs must rise.").length).toBe(1);
  });
});

describe("CommercialTermsFields instalments", () => {
  it("edits an instalment's name, days and share", async () => {
    const user = userEvent.setup();
    show(seed({ model: "MILESTONE" }));
    await user.clear(screen.getByLabelText("Instalment 1 name"));
    await user.type(screen.getByLabelText("Instalment 1 name"), "After 90 days");
    await user.clear(screen.getByLabelText("Instalment 1 days after joining"));
    await user.type(screen.getByLabelText("Instalment 1 days after joining"), "90");
    await user.clear(screen.getByLabelText("Instalment 1 share in percent"));
    await user.type(screen.getByLabelText("Instalment 1 share in percent"), "40");
    expect(latest.milestones[0]).toEqual({ label: "After 90 days", days: "90", share: "40" });
  });

  it("adds and removes instalments, and cannot remove the only one", async () => {
    const user = userEvent.setup();
    show(seed({ model: "MILESTONE" }));
    expect((screen.getByRole("button", { name: "Remove instalment 1" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: /Add instalment/ }));
    expect(latest.milestones).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Remove instalment 2" }));
    expect(latest.milestones).toHaveLength(1);
  });

  it("stops adding at the limit", async () => {
    const user = userEvent.setup();
    show(seed({ model: "MILESTONE" }));
    for (let i = 0; i < 30; i += 1) {
      const add = screen.getByRole("button", { name: /Add instalment/ }) as HTMLButtonElement;
      if (add.disabled) break;
      await user.click(add);
    }
    expect((screen.getByRole("button", { name: /Add instalment/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's sentence for the instalment list", () => {
    show(seed({ model: "MILESTONE" }), { error: new ApiError(400, ["Shares must add to 100%."], undefined, { milestones: ["Shares must add to 100%."] }) });
    expect(screen.getAllByText("Shares must add to 100%.").length).toBe(1);
  });
});
