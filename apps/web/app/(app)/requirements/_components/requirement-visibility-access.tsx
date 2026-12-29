"use client";

import { MAX_VISIBILITY_REASON, VENDOR_VISIBILITY_MODE_LABEL, VENDOR_VISIBILITY_MODES, type VendorVisibilityMode } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { OptionPicker, pagedPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { vendorCode } from "@/lib/codes";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { useJobVisibility, useVendorPickerOptions, useVisibilityOverride, type VisibilityOverride } from "./queries";

const WHOLE_JOB = "job";

/**
 * Who sees a job published to every vendor, right now (T-883, F-150, D-360, D-361): the Owner's head-start rule when it is
 * on, and the Owner's or Manager's overrides, for the whole job or one vendor, each with a reason that the API logs. A vendor
 * never sees any of this; the API enforces the roles and the Manager's scope.
 */
export function RequirementVisibilityAccess({ requirementId }: { requirementId: string }) {
  const canEdit = useCan("vendor_visibility", "edit");
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useJobVisibility(requirementId, page, true);
  useClampPage(data, setPage);
  const { set, clear } = useVisibilityOverride(requirementId);
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState<VisibilityOverride | null>(null);

  if (error) {
    return (
      <ErrorNote variant="plain" size="xs">
        {errorMessage(error)}
      </ErrorNote>
    );
  }
  if (isPending) return <Skeleton className="h-16" />;

  const onClear = (row: VisibilityOverride) => {
    clear.reset();
    setClearing(row);
  };

  return (
    <section aria-labelledby="visibility-access-heading" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h3 id="visibility-access-heading" className="text-sm font-semibold">
        Priority access
      </h3>
      <p className="text-sm text-muted-foreground">
        {data.rule.enabled
          ? data.standardFromAt
            ? `Priority vendors see this job now. Other vendors see it from ${formatDateTimeWithYear(data.standardFromAt)} (${data.rule.headStartHours} hours after it was published).`
            : "Priority access is on. This job has no head-start window, so every vendor sees it."
          : "Priority access is off, so every active, approved vendor sees this job. The Owner turns it on in Settings > Configuration."}
      </p>
      {data.jobOverride && <OverrideLine row={data.jobOverride} onClear={canEdit ? onClear : undefined} disabled={clear.isPending} />}
      {data.items.map((row) => (
        <OverrideLine key={row.vendorId} row={row} onClear={canEdit ? onClear : undefined} disabled={clear.isPending} />
      ))}
      {data.total > 0 && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
      {clearing && (
        <ClearForm
          row={clearing}
          pending={clear.isPending}
          error={clear.error}
          onCancel={() => setClearing(null)}
          onConfirm={(reason) =>
            clear.mutate(
              { vendorId: clearing.vendorId ?? undefined, reason },
              {
                onSuccess: () => {
                  toast.success("Override cleared.");
                  setClearing(null);
                },
              },
            )
          }
        />
      )}
      {open ? (
        <OverrideForm
          hasJobOverride={data.jobOverride !== null}
          pending={set.isPending}
          error={set.error}
          onCancel={() => setOpen(false)}
          onSave={(body) =>
            set.mutate(body, {
              onSuccess: () => {
                toast.success("Override saved.");
                setOpen(false);
              },
            })
          }
        />
      ) : (
        canEdit && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
              Add an override
            </Button>
          </div>
        )
      )}
    </section>
  );
}

function OverrideLine({ row, onClear, disabled }: { row: VisibilityOverride; onClear?: (row: VisibilityOverride) => void; disabled: boolean }) {
  const who = row.vendorId ? `${row.vendorName} (${vendorCode(row.vendorCode ?? 0)})` : "Every vendor";
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl border bg-card px-3 py-2 text-sm">
      <div className="min-w-0">
        <p className="font-medium">
          {who}: {VENDOR_VISIBILITY_MODE_LABEL[row.mode]}
        </p>
        <p className="break-words text-muted-foreground">{row.reason}</p>
        <p className="text-xs text-muted-foreground">
          {row.setByName}, {formatDateTimeWithYear(row.setAt)}
        </p>
      </div>
      {onClear && (
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onClear(row)} aria-label={`Clear override for ${who}`}>
          Clear
        </Button>
      )}
    </div>
  );
}

function ClearForm({
  row,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  row: VisibilityOverride;
  pending: boolean;
  error: Error | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const who = row.vendorId ? (row.vendorName ?? "this vendor") : "every vendor";
  return (
    <form
      className="grid gap-3 rounded-xl border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) onConfirm(reason.trim());
      }}
    >
      <Field id="clear-reason" label={`Why does the override for ${who} end?`} required>
        <Input id="clear-reason" value={reason} maxLength={MAX_VISIBILITY_REASON} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending || reason.trim() === ""}>
          Clear override
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function OverrideForm({
  hasJobOverride,
  pending,
  error,
  onCancel,
  onSave,
}: {
  hasJobOverride: boolean;
  pending: boolean;
  error: Error | null;
  onCancel: () => void;
  onSave: (body: { vendorId?: string; mode: VendorVisibilityMode; reason: string }) => void;
}) {
  const [target, setTarget] = useState(WHOLE_JOB);
  const [vendor, setVendor] = useState<PickerOption | null>(null);
  const [mode, setMode] = useState<VendorVisibilityMode>("FORCE_VISIBLE");
  const [reason, setReason] = useState("");
  const search = useSettledSearch();
  const vendors = pagedPicker(useVendorPickerOptions(target !== WHOLE_JOB, search.q));
  const ready = reason.trim() !== "" && (target === WHOLE_JOB || vendor !== null);

  return (
    <form
      className="grid gap-3 rounded-xl border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSave({ vendorId: target === WHOLE_JOB ? undefined : vendor?.id, mode, reason: reason.trim() });
      }}
    >
      <Field id="override-target" label="Applies to">
        <Select
          value={target}
          onValueChange={(v) => {
            setTarget(v);
            setVendor(null);
          }}
        >
          <SelectTrigger id="override-target" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={WHOLE_JOB}>Every vendor{hasJobOverride ? " (replaces the current one)" : ""}</SelectItem>
            <SelectItem value="vendor">One vendor</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {target !== WHOLE_JOB && (
        <OptionPicker
          id="override-vendor"
          label="Vendor"
          placeholder="Search by name or code"
          selected={vendor}
          onSelect={setVendor}
          typed={search.typed}
          onType={search.setTyped}
          {...vendors.props}
          options={vendors.items?.map((v) => ({ id: v.id, title: v.name, detail: vendorCode(v.code) }))}
          emptyHint="No active vendor matches."
        />
      )}
      <Field id="override-mode" label="What happens">
        <Select value={mode} onValueChange={(v) => setMode(v as VendorVisibilityMode)}>
          <SelectTrigger id="override-mode" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VENDOR_VISIBILITY_MODES.map((m) => (
              <SelectItem key={m} value={m}>
                {VENDOR_VISIBILITY_MODE_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="override-reason" label="Reason" required>
        <Input id="override-reason" value={reason} maxLength={MAX_VISIBILITY_REASON} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p className="text-xs text-muted-foreground">
        A job shared with a vendor by name is always shown to it. An override ends when the job is withdrawn or published again.
      </p>
      {error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(error)}
        </ErrorNote>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending || !ready}>
          Save override
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
