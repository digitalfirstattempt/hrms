"use client";
import { CANDIDATE_IMPORT_MAX_MB, STATEMENT_IMPORT_MAX_ROWS, STATEMENT_KIND } from "@fa/shared";

import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/patterns/status-badge";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatPaise } from "@/lib/money";
import { type StatementImport, useStatementImport } from "./disbursement-queries";
import { payslipCode } from "./format";

const TONE: Record<StatementImport["lines"][number]["outcome"], Tone> = { MATCHED: "info", RECORDED: "success", ALREADY_RECORDED: "neutral", ERROR: "danger" };
const LABEL: Record<StatementImport["lines"][number]["outcome"], string> = { MATCHED: "Will record", RECORDED: "Recorded", ALREADY_RECORDED: "Already recorded", ERROR: "Not matched" };

const lineCount = (count: number) => `${count} ${count === 1 ? "line" : "lines"}`;

/**
 * "Import bank statement" (T-1023, D-394): choose the file, check it (a dry run that writes nothing), then record the matched lines.
 * Lines it cannot match are listed with the reason; a second upload of the same file records nothing new.
 */
export function StatementImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">{open && <ImportForm onClose={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function ImportForm({ onClose }: { onClose: () => void }) {
  const check = useStatementImport(true);
  const record = useStatementImport(false);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const result = record.data ?? check.data;
  const done = record.isSuccess;

  const choose = (next: File | null) => {
    setFile(next);
    check.reset();
    record.reset();
    if (next) check.mutate(next);
  };

  return (
    <Form error={check.error ?? record.error} className="grid gap-4" onSubmit={(e) => e.preventDefault()}>
      <DialogHeader>
        <DialogTitle>Import bank statement</DialogTitle>
        <DialogDescription>
          A CSV (preferred; .xlsx also works) with Reference, Date, Amount and Narration columns. The narration must hold the payslip code (PAY-0001), as the bank file&apos;s narration does. A line is recorded as paid only when its amount equals what is still owed. Optional Status (failed, returned, success), Reason or Return code, and Original reference columns record a failed payment or reverse a returned one with the bank&apos;s reason. Other credits and lines that look like returns are not recorded. Up to {STATEMENT_IMPORT_MAX_ROWS} lines and {CANDIDATE_IMPORT_MAX_MB} MB.
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={input} type="file" accept=".csv,.xlsx" className="sr-only" aria-label="Bank statement file" onChange={(e) => choose(e.target.files?.[0] ?? null)} />
        <Button type="button" variant="outline" onClick={() => input.current?.click()}>
          <Upload /> {file ? "Choose another file" : "Choose file"}
        </Button>
        {file && <span className="truncate text-sm text-muted-foreground">{file.name}</span>}
      </div>
      {check.isPending && <p className="text-sm text-muted-foreground">Checking the file…</p>}
      {result && (
        <>
          <p className="text-sm" role="status">
            {done ? "Recorded" : "Would record"} <span className="font-medium">{lineCount(result.matchedCount)}</span> ({formatPaise(result.matchedPaise)} paid
            {result.failedCount > 0 && `, ${result.failedCount} failed`}
            {result.returnedCount > 0 && `, ${result.returnedCount} returned`}).{" "}
            {result.alreadyRecordedCount > 0 && `${result.alreadyRecordedCount} already recorded. `}
            {result.errorCount > 0 && `${lineCount(result.errorCount)} not matched.`}
          </p>
          <div className="max-h-72 overflow-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline uppercase">Line</TableHead>
                  <TableHead className="text-overline uppercase">Reference</TableHead>
                  <TableHead className="text-overline uppercase">Payslip</TableHead>
                  <TableHead className="text-overline text-right uppercase">Amount</TableHead>
                  <TableHead className="text-overline uppercase">Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.lines.map((l) => (
                  <TableRow key={l.line}>
                    <TableCell className="tabular">{l.line}</TableCell>
                    <TableCell className="font-mono text-xs">{l.reference || "—"}</TableCell>
                    <TableCell>
                      {l.payslipCode !== null ? <span className="font-mono text-xs">{payslipCode(l.payslipCode)}</span> : "—"}
                      {l.employee && <span className="block text-xs text-muted-foreground">{l.employee}</span>}
                    </TableCell>
                    <TableCell className="tabular text-right whitespace-nowrap">{l.amountPaise !== null ? formatPaise(l.amountPaise) : "—"}</TableCell>
                    <TableCell>
                      <StatusBadge tone={TONE[l.outcome]}>{LABEL[l.outcome]}</StatusBadge>
                      {l.kind !== STATEMENT_KIND.PAID && l.outcome !== "ERROR" && <span className="block text-xs">{l.kind === STATEMENT_KIND.FAILED ? "Failed payment" : "Returned payment"}{l.reason ? `: ${l.reason}` : ""}</span>}
                      {l.message && <span className="block text-xs text-muted-foreground">{l.message}</span>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {done ? "Close" : "Cancel"}
        </Button>
        {!done && (
          <Button
            type="button"
            disabled={!file || !check.data || check.data.matchedCount === 0 || record.isPending}
            onClick={() => file && record.mutate(file, { onSuccess: (r) => toast.success(`Recorded ${lineCount(r.matchedCount)}.`) })}
          >
            {record.isPending ? "Recording…" : `Record ${lineCount(check.data?.matchedCount ?? 0)}`}
          </Button>
        )}
      </DialogFooter>
    </Form>
  );
}
