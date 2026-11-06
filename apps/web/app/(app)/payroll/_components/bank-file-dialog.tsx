"use client";

import { Download } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/api/errors";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatPaise } from "@/lib/money";
import { useBankFilePreview, useDownloadBankFile } from "./disbursement-queries";
import { payslipCode } from "./format";

/**
 * "Bank file" (T-1023, D-393): what the month's unpaid approved payslips would put in a bank bulk-transfer CSV, who is left out for
 * missing bank details, then the download. The preview shows no account number; the download logs each reveal.
 */
export function BankFileDialog({ month, open, onOpenChange }: { month: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const preview = useBankFilePreview(month, open);
  const download = useDownloadBankFile();
  const data = preview.data;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Bank file for {month}</DialogTitle>
          <DialogDescription>
            A CSV your bank&apos;s bulk-transfer tool can read. It holds each approved payslip&apos;s balance and the payee&apos;s account number. Open it only where you pay from, and delete it afterwards.
          </DialogDescription>
          <p className="text-sm font-medium text-destructive">
            Import the bank&apos;s statement before you download again. A new file still lists everything not yet recorded as paid, so paying from two files can pay people twice.
          </p>
        </DialogHeader>
        {preview.error ? (
          <LoadError error={preview.error} />
        ) : !data ? (
          <Skeleton className="h-20" />
        ) : (
          <div className="grid gap-3 text-sm">
            <p>
              <span className="font-medium">{data.count}</span> payslips, <span className="font-medium">{formatPaise(data.totalPaise)}</span> in all.
            </p>
            {data.notApprovedCount > 0 && <p className="text-muted-foreground">{data.notApprovedCount} payslips are not approved for payment yet and are left out.</p>}
            {data.missingBankDetails.length > 0 && (
              <div>
                <p className="text-muted-foreground">No account number or IFSC on file, left out:</p>
                <ul className="mt-1 list-disc pl-5">
                  {data.missingBankDetails.map((m) => (
                    <li key={m.code}>
                      {m.employee} <span className="font-mono text-xs text-muted-foreground">{payslipCode(m.code)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            disabled={!data || data.count === 0 || download.isPending}
            onClick={() => download.mutate(month, { onSuccess: () => toast.success("Bank file downloaded."), onError: (e) => toast.error(errorMessage(e)) })}
          >
            <Download /> {download.isPending ? "Preparing…" : "Download CSV"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
