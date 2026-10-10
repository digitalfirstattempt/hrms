"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { useImportLeads, type LeadImportResult } from "./queries";

const TEMPLATE = "name,phone,source,email,skills,experience_months,location,notes\n";

/** `1 lead` / `3 leads`. */
const leads = (count: number) => `${count} ${count === 1 ? "lead" : "leads"}`;

/** The summary line under the form: what was added and what was left out. */
function importSummary(result: LeadImportResult) {
  return `${leads(result.imported)} added, ${result.rejected.length} not imported.`;
}

/** Downloads the header row as a ready-to-fill CSV. */
function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "leads-template.csv";
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Import leads from a CSV file (T-308, D-034), in a right-hand sheet. The good rows are added; rows
 * with a bad or taken phone (or another invalid field) are listed with the reason and the sheet
 * stays open so they can be fixed in the file and imported again.
 */
export function LeadImportSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Import leads from CSV</SheetTitle>
          <SheetDescription>Add many leads at once. Each one is owned by you.</SheetDescription>
        </SheetHeader>
        {open && <ImportForm onClose={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ImportForm({ onClose }: { onClose: () => void }) {
  const importLeads = useImportLeads();
  const [fileError, setFileError] = useState<string | null>(null);
  const [result, setResult] = useState<LeadImportResult | null>(null);
  // Changing the key clears the file input, so a fixed file can be chosen again.
  const [round, setRound] = useState(0);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("file");
    if (!(file instanceof File) || file.size === 0) {
      setFileError("Choose a CSV file.");
      return;
    }
    setFileError(null);
    importLeads.mutate(file, {
      onSuccess: (data) => {
        setResult(data);
        setRound((n) => n + 1);
        toast.success(importSummary(data));
      },
    });
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="import-file" label="CSV file" required error={fileError}>
          <Input
            key={round}
            id="import-file"
            name="file"
            type="file"
            accept=".csv,text/csv"
            {...invalidProps("import-file", fileError)}
            onChange={() => setFileError(null)}
          />
        </Field>
        <div className="grid gap-1 text-sm text-muted-foreground">
          <p>
            The first row names the columns. Required: <span className="font-mono text-xs">name</span>, <span className="font-mono text-xs">phone</span>,{" "}
            <span className="font-mono text-xs">source</span> (for example Naukri or Walk-in). Optional: <span className="font-mono text-xs">email</span>,{" "}
            <span className="font-mono text-xs">skills</span>, <span className="font-mono text-xs">experience_months</span>,{" "}
            <span className="font-mono text-xs">location</span>, <span className="font-mono text-xs">notes</span>.
          </p>
          <p>UTF-8 CSV, up to 1 MB and 500 leads. A phone that another lead already has, or that repeats in the file, is not imported.</p>
          <div>
            <Button type="button" variant="outline" size="sm" onClick={downloadTemplate}>
              <Download /> Download template
            </Button>
          </div>
        </div>
        {importLeads.isError && (
          <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(importLeads.error)}
          </p>
        )}
        {result && <ImportResult result={result} />}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          {result ? "Close" : "Cancel"}
        </Button>
        <Button type="submit" disabled={importLeads.isPending}>
          {importLeads.isPending ? "Importing…" : result ? "Import another file" : "Import leads"}
        </Button>
      </SheetFooter>
    </form>
  );
}

function ImportResult({ result }: { result: LeadImportResult }) {
  return (
    <section aria-live="polite" className="grid gap-3">
      <p className="text-sm font-medium">{importSummary(result)}</p>
      {result.rejected.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline text-right uppercase">Row</TableHead>
                <TableHead className="text-overline uppercase">Name</TableHead>
                <TableHead className="text-overline uppercase">Phone</TableHead>
                <TableHead className="text-overline uppercase">Why it was not imported</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rejected.map((row) => (
                <TableRow key={row.row}>
                  <TableCell className="tabular text-right">{row.row}</TableCell>
                  <TableCell>{row.name || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="font-mono text-xs whitespace-nowrap">{row.phone || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="min-w-56 whitespace-normal text-danger">{row.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
