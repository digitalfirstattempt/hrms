// @vitest-environment jsdom
import { INCENTIVE_SLABS_MAX } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { IncentiveRule } from "./queries";
import { RuleSheet } from "./rule-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null });

const q = vi.hoisted(() => ({ useCreateRule: vi.fn(), useUpdateRule: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("./rule-client-picker", () => ({
  RuleClientPicker: ({ selected, onSelect }: { selected: { title: string } | null; onSelect: (o: { id: string; title: string; detail: string } | null) => void }) => (
    <div>
      <span>client: {selected ? selected.title : "any"}</span>
      <button type="button" onClick={() => onSelect({ id: "c9", title: "Acme", detail: "" })}>
        pick Acme
      </button>
      <button type="button" onClick={() => onSelect(null)}>
        clear client
      </button>
    </div>
  ),
}));

let create: Mutation;
let update: Mutation;
const onOpenChange = vi.fn();

const rule = (over: Record<string, unknown> = {}) =>
  ({
    id: "r1",
    name: "Monthly bonus",
    kind: "PER_JOINING",
    roleScope: "RECRUITER",
    amountPaise: 500000,
    basisPoints: null,
    slabs: [],
    client: null,
    ...over,
  }) as unknown as IncentiveRule;

const field = (label: string | RegExp) => screen.getByLabelText(label);
const set = (label: string | RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const submit = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const add = (r: IncentiveRule | null = null) => render(<RuleSheet rule={r} open onOpenChange={onOpenChange} />);

async function chooseType(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole("combobox", { name: /^Type/ }));
  await user.click(screen.getByRole("option", { name: label }));
}

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  create = mut();
  update = mut();
  q.useCreateRule.mockReturnValue(create);
  q.useUpdateRule.mockReturnValue(update);
});
afterEach(cleanup);

describe("RuleSheet add", () => {
  it("renders nothing while closed", () => {
    render(<RuleSheet rule={null} open={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks for a name and an amount and sends nothing", () => {
    add();
    expect(screen.getByText("Add incentive rule")).toBeTruthy();
    submit("Add rule");
    expect(screen.getByText("Enter a name for the rule.")).toBeTruthy();
    expect(screen.getByText("Enter the amount paid per joining, in rupees.")).toBeTruthy();
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("rejects a zero or malformed amount", () => {
    add();
    set(/^Name/, "Bonus");
    set(/^Amount per joining/, "0");
    submit("Add rule");
    expect(screen.getByText("Enter the amount paid per joining, in rupees.")).toBeTruthy();
    set(/^Amount per joining/, "12abc");
    submit("Add rule");
    expect(create.mutate).not.toHaveBeenCalled();
  });

  it("creates a flat rule for a Recruiter in paise, for any client, from the chosen month", () => {
    add();
    set(/^Name/, "  Monthly bonus ");
    set(/^Amount per joining/, "5,000");
    set(/^First month it counts/, "2026-09");
    submit("Add rule");
    const [body, opts] = create.mutate.mock.calls[0];
    expect(body).toEqual({ name: "Monthly bonus", roleScope: "RECRUITER", kind: "PER_JOINING", clientId: null, activeFrom: "2026-09", amountPaise: 500000 });
    opts.onSuccess({ name: "Monthly bonus" });
    expect(toast.success).toHaveBeenCalledWith("Added Monthly bonus.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("limits the rule to the client that was picked", () => {
    add();
    set(/^Name/, "Acme only");
    set(/^Amount per joining/, "250.50");
    fireEvent.click(screen.getByRole("button", { name: "pick Acme" }));
    expect(screen.getByText("client: Acme")).toBeTruthy();
    submit("Add rule");
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ clientId: "c9", amountPaise: 25050 });
    fireEvent.click(screen.getByRole("button", { name: "clear client" }));
    expect(screen.getByText("client: any")).toBeTruthy();
  });

  it("pays a Team Lead and says who earns it", async () => {
    const user = userEvent.setup();
    add();
    expect(screen.getByText(/The Recruiter who owns the submission earns it\./)).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: /^Pays/ }));
    await user.click(screen.getByRole("option", { name: "Team Lead" }));
    expect(screen.getByText(/The Team Lead of the Recruiter who owns the submission earns it\./)).toBeTruthy();
    set(/^Name/, "TL bonus");
    set(/^Amount per joining/, "100");
    submit("Add rule");
    expect(create.mutate.mock.calls[0][0].roleScope).toBe("TL");
  });

  it("creates a percent rule in basis points", async () => {
    const user = userEvent.setup();
    add();
    await chooseType(user, "Percent of fee");
    expect(screen.queryByLabelText(/^Amount per joining/)).toBeNull();
    set(/^Name/, "Fee share");
    submit("Add rule");
    expect(screen.getByText("Enter a share above 0 and at most 100, with up to two decimals.")).toBeTruthy();
    set(/^Share of the fee/, "12.5");
    submit("Add rule");
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ kind: "PERCENT_OF_FEE", basisPoints: 1250 });
    expect(create.mutate.mock.calls[0][0]).not.toHaveProperty("amountPaise");
  });

  it("builds a slab rule from tiers, with validation and a limit on tiers", async () => {
    const user = userEvent.setup();
    add();
    await chooseType(user, "Monthly slab");
    expect(screen.getByText(/A month's joinings are counted once the month has ended/)).toBeTruthy();
    set(/^Name/, "Slab");
    submit("Add rule");
    expect(screen.getByText("Give every tier a whole number of joinings (1 or more) and an amount in rupees.")).toBeTruthy();

    // one tier cannot be removed
    expect((screen.getByRole("button", { name: "Remove tier 1" }) as HTMLButtonElement).disabled).toBe(true);

    set("From joinings", "3");
    set("₹ per joining", "1500");
    await user.click(screen.getByRole("button", { name: "Add tier" }));
    const froms = screen.getAllByLabelText("From joinings");
    const amounts = screen.getAllByLabelText("₹ per joining");
    fireEvent.change(froms[1] as HTMLElement, { target: { value: "5" } });
    fireEvent.change(amounts[1] as HTMLElement, { target: { value: "2000" } });
    submit("Add rule");
    expect(create.mutate.mock.calls[0][0]).toMatchObject({
      kind: "SLAB",
      slabs: [
        { fromJoinings: 3, amountPaise: 150000 },
        { fromJoinings: 5, amountPaise: 200000 },
      ],
    });
  });

  it("rejects a tier that is not a whole number and removes a tier", async () => {
    const user = userEvent.setup();
    add();
    await chooseType(user, "Monthly slab");
    set(/^Name/, "Slab");
    set("From joinings", "2.5");
    set("₹ per joining", "100");
    submit("Add rule");
    expect(create.mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Add tier" }));
    await user.click(screen.getByRole("button", { name: "Remove tier 2" }));
    expect(screen.getAllByLabelText("From joinings")).toHaveLength(1);
  });

  it("stops adding tiers at the maximum", async () => {
    const user = userEvent.setup();
    add();
    await chooseType(user, "Monthly slab");
    for (let i = 1; i < INCENTIVE_SLABS_MAX; i += 1) await user.click(screen.getByRole("button", { name: "Add tier" }));
    expect(screen.getAllByLabelText("From joinings")).toHaveLength(INCENTIVE_SLABS_MAX);
    expect((screen.getByRole("button", { name: "Add tier" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the API's refusal (409) and a saving label", () => {
    create.error = new ApiError(409, ["You already have 50 live rules."]);
    create.isPending = true;
    add();
    expect(screen.getByText("You already have 50 live rules.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes on Cancel", () => {
    add();
    submit("Cancel");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("RuleSheet edit", () => {
  it("fills a flat rule, fixes the type and saves only what can change", () => {
    add(rule());
    expect(screen.getByText("Edit incentive rule")).toBeTruthy();
    expect((field(/^Name/) as HTMLInputElement).value).toBe("Monthly bonus");
    expect((field(/^Amount per joining/) as HTMLInputElement).value).toBe("5000");
    expect(screen.getByRole("combobox", { name: /^Pays/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("combobox", { name: /^Type/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByLabelText(/^First month it counts/)).toBeNull();
    set(/^Name/, "Bigger bonus");
    set(/^Amount per joining/, "6000.50");
    submit("Save rule");
    const [vars, opts] = update.mutate.mock.calls[0];
    expect(vars).toEqual({ id: "r1", body: { name: "Bigger bonus", clientId: null, amountPaise: 600050 } });
    expect(create.mutate).not.toHaveBeenCalled();
    opts.onSuccess({ name: "Bigger bonus" });
    expect(toast.success).toHaveBeenCalledWith("Saved Bigger bonus.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps the rule's client and lets it be cleared", () => {
    add(rule({ client: { id: "c1", name: "Acme Textiles" } }));
    expect(screen.getByText("client: Acme Textiles")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "clear client" }));
    submit("Save rule");
    expect(update.mutate.mock.calls[0][0].body.clientId).toBeNull();
  });

  it("sends the client id when the client is unchanged", () => {
    add(rule({ client: { id: "c1", name: "Acme Textiles" } }));
    submit("Save rule");
    expect(update.mutate.mock.calls[0][0].body.clientId).toBe("c1");
  });

  it("edits a percent rule", () => {
    add(rule({ kind: "PERCENT_OF_FEE", amountPaise: null, basisPoints: 1000 }));
    expect((field(/^Share of the fee/) as HTMLInputElement).value).toBe("10");
    set(/^Share of the fee/, "0");
    submit("Save rule");
    expect(screen.getByText("Enter a share above 0 and at most 100, with up to two decimals.")).toBeTruthy();
    set(/^Share of the fee/, "7.25");
    submit("Save rule");
    expect(update.mutate.mock.calls[0][0].body).toEqual({ name: "Monthly bonus", clientId: null, basisPoints: 725 });
  });

  it("edits a slab rule with its tiers prefilled", () => {
    add(
      rule({
        kind: "SLAB",
        amountPaise: null,
        slabs: [
          { fromJoinings: 3, amountPaise: 150000 },
          { fromJoinings: 5, amountPaise: 200000 },
        ],
      }),
    );
    const froms = screen.getAllByLabelText("From joinings") as HTMLInputElement[];
    expect(froms.map((f) => f.value)).toEqual(["3", "5"]);
    expect((screen.getAllByLabelText("₹ per joining") as HTMLInputElement[]).map((f) => f.value)).toEqual(["1500", "2000"]);
    submit("Save rule");
    expect(update.mutate.mock.calls[0][0].body).toEqual({
      name: "Monthly bonus",
      clientId: null,
      slabs: [
        { fromJoinings: 3, amountPaise: 150000 },
        { fromJoinings: 5, amountPaise: 200000 },
      ],
    });
  });

  it("starts a slab rule with no tiers on one empty tier", () => {
    add(rule({ kind: "SLAB", amountPaise: null, slabs: [] }));
    expect(screen.getAllByLabelText("From joinings")).toHaveLength(1);
  });

  it("shows a 403 from the API when a Manager edits the Owner's rule", () => {
    update.error = new ApiError(403, ["Only the Owner can change this rule."]);
    add(rule());
    expect(screen.getByText("Only the Owner can change this rule.")).toBeTruthy();
  });

  it("leaves a flat rule with no stored amount empty", () => {
    add(rule({ amountPaise: null }));
    expect((field(/^Amount per joining/) as HTMLInputElement).value).toBe("");
  });

  it("leaves a percent rule with no stored share empty", () => {
    add(rule({ kind: "PERCENT_OF_FEE", amountPaise: null, basisPoints: null }));
    expect((field(/^Share of the fee/) as HTMLInputElement).value).toBe("");
  });
});
