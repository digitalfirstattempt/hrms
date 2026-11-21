"use client";

import { ATTENDANCE_IMPORT_MAX_ROWS } from "@fa/shared";
import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { saveBlob } from "@/lib/save-blob";
import { attendanceErrorReport } from "./attendance-import-report";
import { previewAttendanceCsv, type ImportPreview } from "./attendance-import-preview";
import { useCheckAttendanceImport, useImportAttendance, type AttendanceImportResult } from "./queries";

const TEMPLATE = "email,date,check_in,check_out\n";

/** `1 day` / `3 days`. */
const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

/** The summary line: what was added and what was left out. */
function importSummary(result: AttendanceImportResult) {
  if (result.dryRun) return `Check only, nothing was saved: ${days(result.created)} would be added, ${result.rejected.length} would not be imported.`;
  return `${days(result.created)} added, ${result.rejected.length} not imported.`;
}

function downloadTemplate() {
  saveBlob(new Blob([TEMPLATE], { type: "text/csv" }), "attendance-template.csv");
}

/**
 * Import attendance days from a CSV file (T-2301, NEW-087, T-1911), in a right-hand sheet. The file is checked in the browser
 * (columns, row count) before it goes. "Check rows" (T-2319, D-22319) sends it with `?dryRun=true`: the API runs every check
 * (unknown person, a day that already has attendance, out of scope, a bad time) and lists each refused row with its line and
 * reason, saving nothing. Import then gives the same list and saves the good rows.
 */
export function AttendanceImportSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Import attendance from CSV</SheetTitle>
          <SheetDescription>Record days for people in your attendance scope. A day that already has attendance is never changed.</SheetDescription>
        </SheetHeader>
        {open && <ImportForm onClose={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ImportForm({ onClose }: { onClose: () => void }) {
  const importDays = useImportAttendance();
  const checkRows = useCheckAttendanceImport();
  const [fileError, setFileError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<AttendanceImportResult | null>(null);
  // Changing the key clears the file input, so a fixed file can be chosen again.
  const [round, setRound] = useState(0);

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    setResult(null);
    importDays.reset();
    checkRows.reset();
    const file = event.target.files?.[0];
    if (!file) {
      setPreview(null);
      return;
    }
    setPreview(previewAttendanceCsv(await file.text()));
  };

  const chosenFile = (form: HTMLFormElement) => {
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || file.size === 0) {
      setFileError("Choose a CSV file.");
      return null;
    }
    if (preview && !preview.ok) return null;
    setFileError(null);
    return file;
  };

  const onCheck = (event: React.MouseEvent<HTMLButtonElement>) => {
    const file = event.currentTarget.form ? chosenFile(event.currentTarget.form) : null;
    if (!file) return;
    setResult(null);
    checkRows.mutate(file, { onSuccess: (data) => setResult(data) });
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const file = chosenFile(event.currentTarget);
    if (!file) return;
    importDays.mutate(file, {
      onSuccess: (data) => {
        setResult(data);
        setPreview(null);
        setRound((n) => n + 1);
        toast.success(importSummary(data));
      },
    });
  };

  return (
    <Form error={importDays.error ?? checkRows.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="attendance-import-file" label="CSV file" required error={fileError}>
          <Input
            key={round}
            id="attendance-import-file"
            name="file"
            type="file"
            accept=".csv,text/csv"
            {...invalidProps("attendance-import-file", fileError)}
            onChange={onFile}
          />
        </Field>
        <div className="grid gap-1 text-sm text-muted-foreground">
          <p>
            The first row names the columns. Required: <span className="font-mono text-xs">email</span>, <span className="font-mono text-xs">date</span>{" "}
            (YYYY-MM-DD), <span className="font-mono text-xs">check_in</span> (HH:MM, India time). Optional: <span className="font-mono text-xs">check_out</span>.
          </p>
          <p>UTF-8 CSV, up to {ATTENDANCE_IMPORT_MAX_ROWS} rows. Days in the future are not imported.</p>
          <div>
            <Button type="button" variant="outline" size="sm" onClick={downloadTemplate}>
              <Download /> Download template
            </Button>
          </div>
        </div>
        {preview && !preview.ok && <ErrorNote>{preview.message}</ErrorNote>}
        {preview?.ok && <PreviewTable preview={preview} />}
        <FormErrorNote />
        {result && <ImportResult result={result} />}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          {result ? "Close" : "Cancel"}
        </Button>
        <Button type="button" variant="outline" disabled={checkRows.isPending || importDays.isPending || (preview !== null && !preview.ok)} onClick={onCheck}>
          {checkRows.isPending ? "Checking…" : "Check rows"}
        </Button>
        <Button type="submit" disabled={importDays.isPending || checkRows.isPending || (preview !== null && !preview.ok)}>
          {importDays.isPending ? "Importing…" : "Import attendance"}
        </Button>
      </SheetFooter>
    </Form>
  );
}

function PreviewTable({ preview }: { preview: Extract<ImportPreview, { ok: true }> }) {
  return (
    <section aria-label="File preview" className="grid gap-2">
      <p className="text-sm font-medium">
        {preview.rowCount} {preview.rowCount === 1 ? "row" : "rows"} found. {preview.rowCount > preview.sample.length ? `First ${preview.sample.length}:` : ""}
      </p>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              {preview.headers.map((h) => (
                <TableHead key={h} className="text-overline uppercase">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.sample.map((cells, i) => (
              <TableRow key={i}>
                {cells.map((c, j) => (
                  <TableCell key={j} className="font-mono text-xs whitespace-nowrap">
                    {c || <span className="text-muted-foreground">—</span>}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">Use Check rows to see people, days and times that would be refused before you import; nothing is saved by a check.</p>
    </section>
  );
}

function ImportResult({ result }: { result: AttendanceImportResult }) {
  return (
    <section aria-live="polite" aria-label="Import result" className="grid gap-3">
      <p className="text-sm font-medium">{importSummary(result)}</p>
      {result.rejected.length > 0 && (
        <>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-overline text-right uppercase">Line</TableHead>
                  <TableHead className="text-overline uppercase">Email</TableHead>
                  <TableHead className="text-overline uppercase">{result.dryRun ? "Why it would not be imported" : "Why it was not imported"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.rejected.map((row) => (
                  <TableRow key={`${row.line}-${row.email}`}>
                    <TableCell className="tabular text-right">{row.line}</TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap">{row.email || <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="min-w-56 whitespace-normal text-danger">{row.message}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => saveBlob(new Blob([attendanceErrorReport(result.rejected)], { type: "text/csv" }), "attendance-import-errors.csv")}
            >
              <Download /> Download error report
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
