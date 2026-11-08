"use client";

import { FUNDING_PROMISE_NOTE_MAX } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatMonth, todayInIndia } from "@/lib/datetime";
import { formatPaise, rupeeInputToPaise } from "@/lib/money";
import { useCancelFundingPromise, useFundingPromises, useRecordFundingPromise } from "./queries";

/**
 * A client's funding promises for one month (T-1162, D-1114): the list with Cancel, and a form to record one. The API
 * decides what counts as expected on the report; this dialog only records and cancels. Closing it leaves the report's
 * figures to the refreshed list behind it.
 */
export function FundingPromisesDialog({
  client,
  month,
  payoutOn,
  onClose,
}: {
  client: { id: string; name: string } | null;
  month: string;
  payoutOn: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={client !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{client && <PromisesBody client={client} month={month} payoutOn={payoutOn} />}</DialogContent>
    </Dialog>
  );
}

function PromisesBody({ client, month, payoutOn }: { client: { id: string; name: string }; month: string; payoutOn: string }) {
  const [page, setPage] = useState(1);
  const { data, error, isPending } = useFundingPromises(client.id, month, page, true);
  const record = useRecordFundingPromise();
  const cancel = useCancelFundingPromise();
  const [amountError, setAmountError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const amountPaise = rupeeInputToPaise(String(values.get("amount") ?? ""));
    if (!amountPaise) {
      setAmountError("Enter the promised amount in rupees.");
      return;
    }
    setAmountError(null);
    record.mutate(
      {
        clientId: client.id,
        month,
        amountPaise,
        expectedOn: String(values.get("expectedOn") ?? ""),
        note: String(values.get("note") ?? "") || null,
      },
      {
        onSuccess: () => {
          toast.success("Promise recorded.");
          form.reset();
          setPage(1);
        },
      },
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Funding promises · {client.name}</DialogTitle>
        <DialogDescription>
          What the client has said it will pay towards {formatMonth(month)} payroll. Salaries are paid out on {formatBusinessDate(payoutOn)}; a promise due by then, and not yet past, counts as expected against the shortage.
        </DialogDescription>
      </DialogHeader>
      <div className="grid max-h-[70vh] grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto p-0.5">
        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <p className="text-sm text-muted-foreground">Loading promises…</p>
        ) : data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No promise recorded for this month.</p>
        ) : (
          <ul className="grid gap-2" aria-label="Promises">
            {data.items.map((promise) => (
              <li key={promise.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className={promise.archivedAt ? "tabular font-medium line-through text-muted-foreground" : "tabular font-medium"}>
                    {formatPaise(promise.amountPaise)} by {formatBusinessDate(promise.expectedOn)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {promise.archivedAt ? "Cancelled · " : ""}Recorded by {promise.createdByName}
                    {promise.note ? ` · ${promise.note}` : ""}
                  </p>
                </div>
                {!promise.archivedAt && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={cancel.isPending}
                    onClick={() => cancel.mutate(promise.id, { onSuccess: () => toast.success("Promise cancelled."), onError: (err) => toast.error(errorMessage(err)) })}
                  >
                    Cancel promise
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        <Form error={record.error} onSubmit={onSubmit} aria-label="Record promise" className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t pt-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field id="amount" name="amountPaise" label="Promised amount (₹)" required error={amountError}>
              <Input id="amount" name="amount" inputMode="decimal" required />
            </Field>
            <Field id="expectedOn" label="Promised by" required>
              <Input id="expectedOn" name="expectedOn" type="date" required min={todayInIndia()} defaultValue={todayInIndia()} />
            </Field>
          </div>
          <Field id="note" label="Note">
            <Input id="note" name="note" maxLength={FUNDING_PROMISE_NOTE_MAX} placeholder="Who said it, and how" />
          </Field>
          <FormErrorNote />
          {cancel.error && <ErrorNote>{errorMessage(cancel.error)}</ErrorNote>}
          <div className="flex justify-end">
            <Button type="submit" disabled={record.isPending}>
              {record.isPending ? "Saving…" : "Record promise"}
            </Button>
          </div>
        </Form>
      </div>
    </>
  );
}
