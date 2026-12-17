"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatPaise, paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { wholeOrNull } from "@/lib/number-input";
import { useClampPage } from "@/lib/pagination";
import { usePlatformPlanChanges, usePlatformPlans, useSavePlatformPlan, type PlatformPlan } from "./queries";

const LIMIT_FIELDS = [
  { key: "maxSeats", label: "Seats", min: 1 },
  { key: "maxBranches", label: "Branches", min: 1 },
  { key: "maxStorageMb", label: "Storage (MB)", min: 1 },
  { key: "maxAiCalls", label: "AI calls a month", min: 0 },
  { key: "maxApiCalls", label: "API calls a month", min: 0 },
] as const;

function limitText(value: number | null): string {
  return value === null ? "No limit" : value.toLocaleString("en-IN");
}

/**
 * The plan catalogue as the platform edits it (T-1520, D-803): every plan with its prices and limits, a dialog to add or
 * edit one, and the log of every change. Shown only to a platform admin; the API answers 403 to anyone else.
 */
export function PlatformPlans() {
  const { data, error, refetch } = usePlatformPlans();
  const [editing, setEditing] = useState<PlatformPlan | "new" | null>(null);
  return (
    <section aria-labelledby="platform-plans-heading" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="platform-plans-heading" className="text-xl font-semibold tracking-tight">
          Plans
        </h2>
        <Button size="sm" onClick={() => setEditing("new")}>
          Add plan
        </Button>
      </div>
      {error ? (
        <LoadError error={error} compact onRetry={refetch} />
      ) : !data ? (
        <Skeleton className="h-24" />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead>Monthly</TableHead>
                <TableHead>Yearly</TableHead>
                <TableHead>Limits</TableHead>
                <TableHead>Offered</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((plan) => (
                <TableRow key={plan.id}>
                  <TableCell>
                    <span className="font-medium">{plan.name}</span> <span className="font-mono text-xs text-muted-foreground">{plan.code}</span>
                  </TableCell>
                  <TableCell className="tabular">{formatPaise(plan.monthlyPaise)}</TableCell>
                  <TableCell className="tabular">{formatPaise(plan.yearlyPaise)}</TableCell>
                  <TableCell className="min-w-56 max-w-80 whitespace-normal text-xs text-muted-foreground">
                    {LIMIT_FIELDS.map((f) => `${f.label}: ${limitText(plan[f.key])}`).join(" · ")}
                  </TableCell>
                  <TableCell>
                    <StatusBadge tone={plan.active ? "success" : "neutral"}>{plan.active ? "Yes" : "Switched off"}</StatusBadge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button size="sm" variant="outline" onClick={() => setEditing(plan)} aria-label={`Edit ${plan.name}`}>
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <PlanChanges />
      <PlanSheet plan={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function PlanChanges() {
  const [page, setPage] = useState(1);
  const { data } = usePlatformPlanChanges(page);
  useClampPage(data, setPage);
  if (!data || data.total === 0) return null;
  return (
    <div className="grid gap-2">
      <h3 className="text-sm font-medium">Plan changes</h3>
      <ul className="grid gap-2">
        {data.items.map((c) => (
          <li key={c.id} className="rounded-md border p-3 text-sm">
            <p>
              <span className="font-mono text-xs">{c.planCode}</span> {c.action === "CREATED" ? "created" : "changed"} by {c.changedBy.name}
              <span className="text-muted-foreground"> · {formatDateTimeWithYear(c.createdAt)}</span>
            </p>
            {c.action === "UPDATED" && (
              <p className="text-xs text-muted-foreground break-words">
                {Object.keys(c.toValue)
                  .map((k) => `${k}: ${String(c.fromValue?.[k] ?? "none")} to ${String(c.toValue[k] ?? "none")}`)
                  .join(" · ")}
              </p>
            )}
          </li>
        ))}
      </ul>
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </div>
  );
}

function PlanSheet({ plan, onClose }: { plan: PlatformPlan | "new" | null; onClose: () => void }) {
  return (
    <Sheet open={plan !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent size="lg">
        {plan !== null && <PlanForm key={plan === "new" ? "new" : plan.id} plan={plan === "new" ? null : plan} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function PlanForm({ plan, onClose }: { plan: PlatformPlan | null; onClose: () => void }) {
  const save = useSavePlatformPlan();
  const [priceError, setPriceError] = useState<{ monthly?: string; yearly?: string }>({});
  return (
    <Form
      error={save.error}
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const monthly = rupeeInputToPaise(String(data.get("monthly") ?? ""));
        const yearly = rupeeInputToPaise(String(data.get("yearly") ?? ""));
        const problems: { monthly?: string; yearly?: string } = {};
        if (typeof monthly !== "number") problems.monthly = "Enter the monthly price in rupees.";
        if (typeof yearly !== "number") problems.yearly = "Enter the yearly price in rupees.";
        setPriceError(problems);
        if (typeof monthly !== "number" || typeof yearly !== "number") return;
        const text = (name: string) => String(data.get(name) ?? "");
        const limits = {
          maxSeats: wholeOrNull(text("maxSeats")),
          maxBranches: wholeOrNull(text("maxBranches")),
          maxStorageMb: wholeOrNull(text("maxStorageMb")),
          maxAiCalls: wholeOrNull(text("maxAiCalls")),
          maxApiCalls: wholeOrNull(text("maxApiCalls")),
        };
        const common = { name: text("name"), description: text("description"), monthlyPaise: monthly, yearlyPaise: yearly, active: data.get("active") === "on", ...limits };
        const done = () => {
          toast.success(plan ? "Plan saved." : "Plan added.");
          onClose();
        };
        if (plan) save.mutate({ id: plan.id, update: common }, { onSuccess: done });
        else save.mutate({ create: { ...common, code: text("code").toUpperCase() } }, { onSuccess: done });
      }}
    >
      <SheetHeader>
        <SheetTitle>{plan ? `Edit ${plan.name}` : "Add plan"}</SheetTitle>
        <SheetDescription>
          {plan
            ? "Agencies already on this plan pay the new price from their next renewal. Each change is logged."
            : "A new plan is offered to agencies at once unless you switch it off."}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          {!plan && (
            <Field id="plan-code" name="code" label="Code" required hint="Capital letters, digits and underscore. It never changes.">
              <Input id="plan-code" name="code" required maxLength={30} className="font-mono uppercase" />
            </Field>
          )}
          <div className={plan ? "min-w-0 sm:col-span-2" : "min-w-0"}>
            <Field id="plan-name" name="name" label="Name" required>
              <Input id="plan-name" name="name" required maxLength={60} defaultValue={plan?.name} />
            </Field>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <Field id="plan-description" name="description" label="Description" required>
              <Textarea id="plan-description" name="description" required rows={2} maxLength={300} defaultValue={plan?.description} />
            </Field>
          </div>
          <Field id="plan-monthly" name="monthlyPaise" label="Monthly price (₹)" required error={priceError.monthly}>
            <Input id="plan-monthly" name="monthly" inputMode="decimal" required defaultValue={plan ? paiseToRupeeInput(plan.monthlyPaise) : ""} className="tabular" />
          </Field>
          <Field id="plan-yearly" name="yearlyPaise" label="Yearly price (₹)" required error={priceError.yearly}>
            <Input id="plan-yearly" name="yearly" inputMode="decimal" required defaultValue={plan ? paiseToRupeeInput(plan.yearlyPaise) : ""} className="tabular" />
          </Field>
        </div>
        <fieldset className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <legend className="mb-3 pt-2 text-sm font-medium">Limits (empty is no limit)</legend>
          {LIMIT_FIELDS.map((f) => (
            <Field key={f.key} id={`plan-${f.key}`} name={f.key} label={f.label}>
              <Input id={`plan-${f.key}`} name={f.key} type="number" min={f.min} step={1} defaultValue={plan?.[f.key] ?? ""} className="tabular" />
            </Field>
          ))}
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" className="size-4 accent-primary" defaultChecked={plan?.active ?? true} />
          Offered to agencies
        </label>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save plan"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
