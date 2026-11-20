"use client";

import {
  INCENTIVE_ROLE_SCOPES,
  INCENTIVE_ROLE_SCOPE_LABEL,
  INCENTIVE_RULE_KINDS,
  INCENTIVE_RULE_KIND_LABEL,
  INCENTIVE_SLABS_MAX,
  type IncentiveRoleScope,
  type IncentiveRuleKind,
} from "@fa/shared";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import type { PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { basisPointsToPercentText, percentTextToBasisPoints } from "@/lib/deductions";
import { currentMonthInIndia } from "@/lib/datetime";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { RuleClientPicker } from "./rule-client-picker";
import { useCreateRule, useUpdateRule, type IncentiveRule } from "./queries";

type TierDraft = { key: number; from: string; amount: string };

/** Add a rule (`rule` null) or edit one, in a right-hand sheet. The type, who it is for and the first month are fixed once it exists. */
export function RuleSheet({ rule, open, onOpenChange }: { rule: IncentiveRule | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{rule ? "Edit incentive rule" : "Add incentive rule"}</SheetTitle>
          <SheetDescription>
            {rule ? "A change applies to incentives raised after it. Incentives already raised keep what they were worked out with." : "Pays a Recruiter or a Team Lead when a joining matures (the joining date plus the client's billing days)."}
          </SheetDescription>
        </SheetHeader>
        {open && <RuleForm key={rule?.id ?? "new"} rule={rule} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function RuleForm({ rule, onDone }: { rule: IncentiveRule | null; onDone: () => void }) {
  const create = useCreateRule();
  const update = useUpdateRule();
  const mutation = rule ? update : create;
  const [roleScope, setRoleScope] = useState<IncentiveRoleScope>(rule?.roleScope ?? "RECRUITER");
  const [kind, setKind] = useState<IncentiveRuleKind>(rule?.kind ?? "PER_JOINING");
  const [client, setClient] = useState<PickerOption | null>(rule?.client ? { id: rule.client.id, title: rule.client.name, detail: "" } : null);
  const [tiers, setTiers] = useState<TierDraft[]>(
    rule && rule.slabs.length > 0 ? rule.slabs.map((s, i) => ({ key: i, from: String(s.fromJoinings), amount: paiseToRupeeInput(s.amountPaise) })) : [{ key: 0, from: "", amount: "" }],
  );
  const [nextKey, setNextKey] = useState(rule?.slabs.length ?? 1);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const found: Record<string, string> = {};
    const name = text("name");
    if (!name) found.name = "Enter a name for the rule.";
    let amountPaise: number | null = null;
    let basisPoints: number | null = null;
    const onReceipts = form.get("onReceipts") === "on";
    let slabs: { fromJoinings: number; amountPaise: number }[] = [];
    if (kind === "PER_JOINING") {
      const paise = rupeeInputToPaise(text("amount"));
      if (paise === null || paise === undefined || paise < 1) found.amountPaise = "Enter the amount paid per joining, in rupees.";
      else amountPaise = paise;
    } else if (kind === "PERCENT_OF_FEE") {
      basisPoints = percentTextToBasisPoints(text("percent"));
      if (basisPoints === null) found.basisPoints = "Enter a share above 0 and at most 100, with up to two decimals.";
    } else {
      const parsed = tiers.map((tier) => ({ fromJoinings: Number(tier.from), paise: rupeeInputToPaise(tier.amount) }));
      if (parsed.some((t) => !Number.isInteger(t.fromJoinings) || t.fromJoinings < 1 || t.paise === null || t.paise === undefined || t.paise < 1)) {
        found.slabs = "Give every tier a whole number of joinings (1 or more) and an amount in rupees.";
      } else {
        slabs = parsed.map((t) => ({ fromJoinings: t.fromJoinings, amountPaise: t.paise ?? 0 }));
      }
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const onSuccess = (saved: IncentiveRule) => {
      toast.success(rule ? `Saved ${saved.name}.` : `Added ${saved.name}.`);
      onDone();
    };
    if (rule) {
      update.mutate(
        {
          id: rule.id,
          body: {
            name,
            clientId: client?.id ?? null,
            ...(kind === "PER_JOINING" && { amountPaise }),
            ...(kind === "PERCENT_OF_FEE" && { basisPoints, onReceipts }),
            ...(kind === "SLAB" && { slabs }),
          },
        },
        { onSuccess },
      );
    } else {
      create.mutate(
        {
          name,
          roleScope,
          kind,
          clientId: client?.id ?? null,
          activeFrom: text("activeFrom") || currentMonthInIndia(),
          ...(kind === "PER_JOINING" && { amountPaise }),
          ...(kind === "PERCENT_OF_FEE" && { basisPoints, onReceipts }),
          ...(kind === "SLAB" && { slabs }),
        },
        { onSuccess },
      );
    }
  };

  return (
    <Form error={mutation.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="name" label="Name" required error={errors.name}>
          <Input id="name" name="name" defaultValue={rule?.name ?? ""} maxLength={80} placeholder="Monthly joining bonus" autoComplete="off" />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="rule-role" name="roleScope" label="Pays" required>
            <Select value={roleScope} onValueChange={(v) => setRoleScope(INCENTIVE_ROLE_SCOPES.find((r) => r === v) ?? "RECRUITER")} disabled={rule !== null}>
              <SelectTrigger id="rule-role" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INCENTIVE_ROLE_SCOPES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {INCENTIVE_ROLE_SCOPE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="rule-kind" name="kind" label="Type" required>
            <Select value={kind} onValueChange={(v) => setKind(INCENTIVE_RULE_KINDS.find((k) => k === v) ?? "PER_JOINING")} disabled={rule !== null}>
              <SelectTrigger id="rule-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INCENTIVE_RULE_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {INCENTIVE_RULE_KIND_LABEL[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">
          {roleScope === "RECRUITER" ? "The Recruiter who owns the submission earns it." : "The Team Lead of the Recruiter who owns the submission earns it."}{" "}
          {kind === "SLAB" ? "A month's joinings are counted once the month has ended and all of them have matured." : "It is raised once the joining has matured."}
        </p>

        {kind === "PER_JOINING" && (
          <Field id="amount" name="amountPaise" label="Amount per joining (₹)" required error={errors.amountPaise}>
            <Input id="amount" name="amount" inputMode="decimal" defaultValue={rule?.amountPaise != null ? paiseToRupeeInput(rule.amountPaise) : ""} autoComplete="off" className="tabular" />
          </Field>
        )}
        {kind === "PERCENT_OF_FEE" && (
          <Field id="percent" name="basisPoints" label="Share of the fee (%)" required error={errors.basisPoints} hint="Of the fee billed to the client: the job's own fee, else the client's.">
            <Input id="percent" name="percent" inputMode="decimal" defaultValue={rule?.basisPoints != null ? basisPointsToPercentText(rule.basisPoints) : ""} autoComplete="off" className="tabular" />
          </Field>
        )}
        {kind === "PERCENT_OF_FEE" && (
          <Field id="onReceipts" label="Pay on money received" hint="Pay the share of what the client has actually paid, once the invoice has nothing outstanding. Off: the share of the fee billed, when the joining matures.">
            <input id="onReceipts" name="onReceipts" type="checkbox" className="size-4 accent-primary" defaultChecked={rule?.onReceipts ?? false} />
          </Field>
        )}
        {kind === "SLAB" && (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Tiers (joinings in a month)</legend>
            <p className="text-xs text-muted-foreground">Once a tier is reached, every joining of that month pays its amount, not only the ones above it.</p>
            {tiers.map((tier, index) => (
              <div key={tier.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-end gap-2">
                <div className="grid gap-1">
                  <label htmlFor={`tier-from-${tier.key}`} className="text-xs text-muted-foreground">
                    From joinings
                  </label>
                  <Input id={`tier-from-${tier.key}`} inputMode="numeric" value={tier.from} onChange={(e) => setTiers(tiers.map((t) => (t.key === tier.key ? { ...t, from: e.target.value } : t)))} autoComplete="off" className="tabular" />
                </div>
                <div className="grid gap-1">
                  <label htmlFor={`tier-amount-${tier.key}`} className="text-xs text-muted-foreground">
                    ₹ per joining
                  </label>
                  <Input id={`tier-amount-${tier.key}`} inputMode="decimal" value={tier.amount} onChange={(e) => setTiers(tiers.map((t) => (t.key === tier.key ? { ...t, amount: e.target.value } : t)))} autoComplete="off" className="tabular" />
                </div>
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove tier ${index + 1}`} disabled={tiers.length === 1} onClick={() => setTiers(tiers.filter((t) => t.key !== tier.key))}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            {errors.slabs && <p className="text-xs text-danger">{errors.slabs}</p>}
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={tiers.length >= INCENTIVE_SLABS_MAX}
                onClick={() => {
                  setTiers([...tiers, { key: nextKey, from: "", amount: "" }]);
                  setNextKey(nextKey + 1);
                }}
              >
                <Plus /> Add tier
              </Button>
            </div>
          </fieldset>
        )}

        <RuleClientPicker selected={client} onSelect={setClient} />

        {!rule && (
          <Field id="activeFrom" label="First month it counts" required hint="Joinings and months before it are ignored. Up to a year back.">
            <Input id="activeFrom" name="activeFrom" type="month" required defaultValue={currentMonthInIndia()} />
          </Field>
        )}
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : rule ? "Save rule" : "Add rule"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
