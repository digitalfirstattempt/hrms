"use client";

import { PAY_COMPONENT_KINDS, PAY_COMPONENT_KIND_LABEL, type PayComponentKind } from "@fa/shared";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, PICKER_PAGE_SIZE, nextPickerPage, pagedPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api/client";
import { unwrap } from "@/lib/api/errors";
import { basisPointsToPercentText, percentTextToBasisPoints } from "@/lib/deductions";
import { paiseToRupeeInput, rupeeInputToPaise } from "@/lib/money";
import { useDeductionComponents } from "./deduction-queries";
import { useCreateDeductionOverride, useUpdateDeductionOverride, type DeductionOverride } from "./deduction-override-queries";

/** The most deductions that exist is 12 (`DEDUCTION_COMPONENTS_MAX`): one page holds them all. */
const COMPONENTS_PAGE = 20;

/** People matching `q` (`GET /employees`), a small page at a time with the next page on scroll (T-2444a). */
function usePersonOptions(q: string) {
  return useInfiniteQuery({
    queryKey: ["deduction-override-person-picker", q],
    queryFn: ({ pageParam }) => unwrap(api.GET("/employees", { params: { query: { q: q || undefined, page: pageParam, pageSize: PICKER_PAGE_SIZE } } })),
    initialPageParam: 1,
    getNextPageParam: nextPickerPage,
    placeholderData: keepPreviousData,
  });
}

type Props = { open: boolean; override: DeductionOverride | null; onOpenChange: (open: boolean) => void };

/** Add or edit one person's exception to a deduction (T-752, D-085). `override` null with `open` = add. */
export function DeductionOverrideDialog({ open, override, onOpenChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <OverrideForm key={override?.id ?? "new"} override={override} onDone={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function OverrideForm({ override, onDone }: { override: DeductionOverride | null; onDone: () => void }) {
  const create = useCreateDeductionOverride();
  const update = useUpdateDeductionOverride();
  const mutation = override ? update : create;
  const search = useSettledSearch();
  const people = pagedPicker(usePersonOptions(search.q));
  const deductions = useDeductionComponents(1, COMPONENTS_PAGE);

  const [person, setPerson] = useState<PickerOption | null>(null);
  const [componentId, setComponentId] = useState(override?.component.id ?? "");
  const [exempt, setExempt] = useState(override?.exempt ?? true);
  const [kind, setKind] = useState<PayComponentKind>(override?.kind ?? "PERCENT_OF_GROSS");
  const [value, setValue] = useState(
    override?.value != null ? (override.kind === "FLAT_PAISE" ? paiseToRupeeInput(override.value) : basisPointsToPercentText(override.value)) : "",
  );
  const [cap, setCap] = useState(override?.capPaise != null ? paiseToRupeeInput(override.capPaise) : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const percent = kind === "PERCENT_OF_GROSS";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!override && !person) found.person = "Choose a person.";
    if (!override && !componentId) found.componentId = "Choose a deduction.";
    const amount = exempt ? null : percent ? percentTextToBasisPoints(value) : rupeeInputToPaise(value);
    if (!exempt && (amount === null || amount === undefined || amount <= 0)) {
      found.value = percent ? "Enter a percentage above 0, up to 100, with at most two decimals." : "Enter an amount in rupees above 0.";
    }
    const capPaise = !exempt && percent ? rupeeInputToPaise(cap) : null;
    if (capPaise === undefined || capPaise === 0) found.capPaise = "Enter an amount in rupees above 0, or leave it empty for no cap.";
    setErrors(found);
    if (Object.keys(found).length > 0 || capPaise === undefined) return;

    const rate = exempt ? {} : { kind, value: amount ?? undefined, capPaise };
    const done = () => {
      toast.success(override ? "Exception saved." : "Exception added.");
      onDone();
    };
    if (override) update.mutate({ id: override.id, body: { exempt, ...rate } }, { onSuccess: done });
    else if (person) create.mutate({ userId: person.id, componentId, exempt, ...rate }, { onSuccess: done });
  };

  return (
    <Form error={mutation.error} className="grid gap-4" onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{override ? "Edit exception" : "Add exception"}</DialogTitle>
        <DialogDescription>
          {override ? `${override.user.name} and ${override.component.name}` : "Exempt one person from a deduction, or give them a different rate."} It applies to payslips written from now on.
        </DialogDescription>
      </DialogHeader>
      {!override && (
        <>
          <OptionPicker
            id="override-person"
            label="Person"
            placeholder="Search name or email"
            selected={person}
            onSelect={setPerson}
            error={errors.person}
            typed={search.typed}
            onType={search.setTyped}
            {...people.props}
            options={people.items?.map((p) => ({ id: p.id, title: p.name, detail: p.email }))}
            emptyHint="No one matches."
          />
          <Field id="override-component" label="Deduction" required error={errors.componentId}>
            <Select value={componentId} onValueChange={setComponentId}>
              <SelectTrigger id="override-component" className="w-full">
                <SelectValue placeholder={deductions.isPending ? "Loading…" : "Choose a deduction"} />
              </SelectTrigger>
              <SelectContent>
                {deductions.data?.items.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </>
      )}
      <Field id="override-mode" label="For this person">
        <Select value={exempt ? "exempt" : "rate"} onValueChange={(next) => setExempt(next === "exempt")}>
          <SelectTrigger id="override-mode" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="exempt">Exempt: takes nothing off</SelectItem>
            <SelectItem value="rate">A different rate</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {!exempt && (
        <>
          <Field id="override-kind" label="How it is worked out" required>
            <Select value={kind} onValueChange={(next) => setKind(next as PayComponentKind)}>
              <SelectTrigger id="override-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAY_COMPONENT_KINDS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {PAY_COMPONENT_KIND_LABEL[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="override-value" label={percent ? "Percentage of gross pay" : "Amount each month (₹)"} required error={errors.value}>
            <Input id="override-value" inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} placeholder={percent ? "6" : "100"} />
          </Field>
          {percent && (
            <Field id="override-cap" label="Most per month (₹)" error={errors.capPaise} hint="Optional. Leave empty for no limit.">
              <Input id="override-cap" inputMode="decimal" value={cap} onChange={(event) => setCap(event.target.value)} />
            </Field>
          )}
        </>
      )}
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
