"use client";

import { EMPLOYEE_TYPES, EMPLOYEE_TYPE_LABEL, MAX_LEAVE_NAME_LENGTH, type EmployeeType } from "@fa/shared";
import { CalendarCheck, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ChoiceGroup } from "@/components/patterns/choice-group";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLeaveTypes, useSaveLeaveType, type LeaveType } from "./leave-policy-queries";

const PAGE_SIZE = 10;

/** What a type's allowance rules say, for its table cell: "12 days a year", plus carry-forward and pro-rating when set (T-762, D-087). */
export function allowanceText(type: Pick<LeaveType, "yearlyAllowanceDays" | "carryForwardDays" | "prorateFirstYear"> & { compOff?: boolean }) {
  if (type.compOff) return "Comp-off earned";
  if (type.yearlyAllowanceDays === null) return "No limit";
  const rules = [type.carryForwardDays > 0 ? `carry up to ${type.carryForwardDays}` : "", type.prorateFirstYear ? "pro-rated first year" : ""].filter(Boolean);
  return rules.length === 0 ? String(type.yearlyAllowanceDays) : `${type.yearlyAllowanceDays} (${rules.join(", ")})`;
}

/** The Owner's leave types: name, paid or unpaid, yearly allowance, who it is for. A type is retired, never deleted. */
export function LeaveTypesCard() {
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<LeaveType | "new" | null>(null);
  const { data, error, isPending, refetch, isFetching } = useLeaveTypes(page, PAGE_SIZE);
  const retire = useSaveLeaveType();

  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Leave types</h3>
          <p className="mt-1 text-sm text-muted-foreground">Staff pick one when they ask for leave. A paid type can have a yearly allowance in days (with none there is no limit), carry unused days into the next year, and be limited to one employee type. The days of the comp-off type are the comp-off people earn by working on a holiday.</p>
        </div>
        <Button size="sm" onClick={() => setEditing("new")}>
          <Plus /> Add leave type
        </Button>
      </div>
      <div className="mt-3">
        {error ? (
          <LoadError error={error} compact onRetry={() => void refetch()} />
        ) : isPending ? (
          <Skeleton className="h-24" />
        ) : data.items.length === 0 ? (
          <EmptyState icon={CalendarCheck} title="No leave types" hint="Add one so staff can ask for leave." compact />
        ) : (
          <div className="grid gap-3">
            <div className="overflow-x-auto rounded-lg border">
              <Table aria-busy={isFetching}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-overline uppercase">Name</TableHead>
                    <TableHead className="text-overline uppercase">Pay</TableHead>
                    <TableHead className="text-overline text-right uppercase">Days a year</TableHead>
                    <TableHead className="text-overline uppercase">For</TableHead>
                    <TableHead className="text-overline uppercase">Status</TableHead>
                    <TableHead className="text-overline text-right uppercase">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((type) => (
                    <TableRow key={type.id}>
                      <TableCell className="font-medium">{type.name}</TableCell>
                      <TableCell>{type.paid ? "Paid" : "Unpaid"}</TableCell>
                      <TableCell className="tabular text-right">{allowanceText(type)}</TableCell>
                      <TableCell>{type.appliesToEmployeeTypes.length === 0 ? "Everyone" : type.appliesToEmployeeTypes.map((t) => EMPLOYEE_TYPE_LABEL[t]).join(", ")}</TableCell>
                      <TableCell>
                        <StatusBadge tone={type.active ? "success" : "neutral"}>{type.active ? "In use" : "Retired"}</StatusBadge>
                      </TableCell>
                      <TableCell className="space-x-2 text-right whitespace-nowrap">
                        <Button variant="outline" size="sm" onClick={() => setEditing(type)} aria-label={`Edit ${type.name}`}>
                          Edit
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={retire.isPending}
                          aria-label={`${type.active ? "Retire" : "Restore"} ${type.name}`}
                          onClick={() =>
                            retire.mutate(
                              { id: type.id, body: { active: !type.active } },
                              { onSuccess: () => toast.success(`${type.name} ${type.active ? "retired" : "back in use"}.`), onError: (e) => toast.error(e.message) },
                            )
                          }
                        >
                          {type.active ? "Retire" : "Restore"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        )}
      </div>
      <LeaveTypeSheet editing={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function LeaveTypeSheet({ editing, onClose }: { editing: LeaveType | "new" | null; onClose: () => void }) {
  return (
    <Sheet open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>{editing === "new" ? "Add leave type" : "Edit leave type"}</SheetTitle>
          <SheetDescription>Changes apply to new requests at once. Leave already counted keeps its days.</SheetDescription>
        </SheetHeader>
        {editing !== null && <LeaveTypeForm type={editing === "new" ? null : editing} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function LeaveTypeForm({ type, onClose }: { type: LeaveType | null; onClose: () => void }) {
  const save = useSaveLeaveType();
  const [paid, setPaid] = useState(type?.paid ?? true);
  const [allowance, setAllowance] = useState(type?.yearlyAllowanceDays?.toString() ?? "");
  const [carry, setCarry] = useState(type?.carryForwardDays ? String(type.carryForwardDays) : "");
  const [prorate, setProrate] = useState(type?.prorateFirstYear ?? false);
  const [employeeTypes, setEmployeeTypes] = useState<EmployeeType[]>(type?.appliesToEmployeeTypes ?? []);
  const [compOff, setCompOff] = useState(type?.compOff ?? false);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    // A comp-off type is paid and its days are the credits earned (T-2190), so it sends no allowance of its own.
    const days = paid && !compOff && allowance.trim() !== "" ? Number(allowance) : null;
    // Carry-forward and pro-rating belong to an allowance: without one they are sent off, not left to fail.
    const capped = days !== null;
    save.mutate(
      {
        id: type?.id ?? null,
        body: { name, paid, yearlyAllowanceDays: days, carryForwardDays: capped && carry.trim() !== "" ? Number(carry) : 0, prorateFirstYear: capped && prorate, appliesToEmployeeTypes: employeeTypes, compOff: paid && compOff },
      },
      {
        onSuccess: () => {
          toast.success(`${name} saved.`);
          onClose();
        },
      },
    );
  };

  return (
    <Form error={save.error} className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
      <SheetBody className="gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="name" label="Name" required>
            <Input id="name" name="name" required maxLength={MAX_LEAVE_NAME_LENGTH} defaultValue={type?.name ?? ""} placeholder="Casual leave" />
          </Field>
          <Field id="paid" label="Pay">
            <Select
              value={paid ? "paid" : "unpaid"}
              onValueChange={(v) => {
                setPaid(v === "paid");
                // Unpaid leave has no allowance, so nothing to carry or pro-rate either.
                if (v === "unpaid") {
                  setAllowance("");
                  setCarry("");
                  setProrate(false);
                }
              }}
            >
              <SelectTrigger id="paid" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="unpaid">Unpaid</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <label className="flex min-h-9 cursor-pointer items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" disabled={!paid} checked={paid && compOff} onChange={(e) => setCompOff(e.target.checked)} />
            <span>
              Comp-off leave
              <span className="block text-xs text-muted-foreground">Its days are the comp-off earned by working on a holiday: a full day, or half for a short day. One type can be comp-off.</span>
            </span>
          </label>
          <Field id="yearlyAllowanceDays" label="Days a year" hint={!paid ? "Unpaid leave has no yearly allowance." : compOff ? "Comp-off days come from holiday work." : "Leave empty for no limit."}>
            <Input
              id="yearlyAllowanceDays"
              name="yearlyAllowanceDays"
              type="number"
              inputMode="numeric"
              min={1}
              max={366}
              step={1}
              disabled={!paid || compOff}
              value={compOff ? "" : allowance}
              onChange={(e) => {
                setAllowance(e.target.value);
                if (e.target.value.trim() === "") {
                  setCarry("");
                  setProrate(false);
                }
              }}
            />
          </Field>
          <Field id="carryForwardDays" label="Carry forward (days)" hint="The most unused days of last year that add to this year. Leave empty for none. Needs a yearly allowance.">
            <Input id="carryForwardDays" name="carryForwardDays" type="number" inputMode="numeric" min={0} max={366} step={1} disabled={!paid || compOff || allowance.trim() === ""} value={compOff ? "" : carry} onChange={(e) => setCarry(e.target.value)} />
          </Field>
          <label className="flex min-h-9 cursor-pointer items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" disabled={!paid || compOff || allowance.trim() === ""} checked={!compOff && prorate} onChange={(e) => setProrate(e.target.checked)} />
            <span>
              Pro-rate the first year
              <span className="block text-xs text-muted-foreground">A person who joins during the year gets the allowance by the months left, joining month included.</span>
            </span>
          </label>
          <div className="min-w-0 sm:col-span-2">
            <ChoiceGroup legend="For employee types" hint="Tick none for every type." options={EMPLOYEE_TYPES} labels={EMPLOYEE_TYPE_LABEL} chosen={employeeTypes} onChange={setEmployeeTypes} />
          </div>
        </div>
        <FormErrorNote />
      </SheetBody>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
