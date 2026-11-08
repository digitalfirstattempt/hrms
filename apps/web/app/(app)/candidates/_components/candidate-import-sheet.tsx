"use client";

import { CANDIDATE_IMPORT_FIELDS, CANDIDATE_IMPORT_MAX_MB, CANDIDATE_IMPORT_MAX_ROWS, CONSENT_SOURCE_LABEL, CONSENT_SOURCES, canAccess, findNavItem } from "@fa/shared";
import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { RequirementPicker } from "@/components/patterns/requirement-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCandidateFields } from "@/lib/candidate-fields";
import { vendorCode } from "@/lib/codes";
import { useCurrentUser } from "@/lib/session";
import { saveBlob } from "@/lib/save-blob";
import { importErrorReport } from "./import-report";
import { useImportCandidates, useImportVendorOptions, usePreviewCandidateImport, type CandidateImportPreview, type CandidateImportResult } from "./queries";

const SKIP = "__skip__";
const TEMPLATE = `${CANDIDATE_IMPORT_FIELDS.map((field) => field.label).join(",")}\n`;

/** `1 candidate` / `3 candidates`. */
const candidates = (count: number) => `${count} ${count === 1 ? "candidate" : "candidates"}`;

/** The line under the form: what was added (or would be) and what was left out. */
function summary(result: CandidateImportResult) {
  const left = `${result.rejected.length} not imported`;
  return result.validateOnly ? `${candidates(result.valid)} ready to import, ${left}.` : `${candidates(result.imported)} added, ${left}.`;
}

/**
 * Import candidates from a CSV or Excel file (T-840, F-107), in a right-hand sheet. Three steps: choose the file, check
 * which column fills which field (the API suggests one), then check the rows or import. Good rows are added as
 * candidates you own; the rest are listed with the reason and can be downloaded as an error report to fix and upload again.
 */
export function CandidateImportSheet({ open, onOpenChange, onImported }: { open: boolean; onOpenChange: (open: boolean) => void; onImported?: () => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Import candidates</SheetTitle>
          <SheetDescription>Add many candidates from a CSV or Excel file. Each one is owned by you.</SheetDescription>
        </SheetHeader>
        {open && <ImportFlow onClose={() => onOpenChange(false)} onImported={onImported} />}
      </SheetContent>
    </Sheet>
  );
}

function ImportFlow({ onClose, onImported }: { onClose: () => void; onImported?: () => void }) {
  const preview = usePreviewCandidateImport();
  const run = useImportCandidates();
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<CandidateImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [customMapping, setCustomMapping] = useState<Record<string, string>>({});
  const fields = useCandidateFields();
  const [consentSource, setConsentSource] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [result, setResult] = useState<CandidateImportResult | null>(null);
  const [vendor, setVendor] = useState<PickerOption | null>(null);
  const [vendorAgreed, setVendorAgreed] = useState(false);
  const [requirement, setRequirement] = useState<PickerOption | null>(null);
  // Changing the key clears the file input, so a fixed file can be chosen again.
  const [round, setRound] = useState(0);

  const reset = () => {
    setFile(null);
    setRead(null);
    setMapping({});
    setCustomMapping({});
    setResult(null);
    setVendor(null);
    setVendorAgreed(false);
    setRequirement(null);
    setRound((n) => n + 1);
    preview.reset();
    run.reset();
  };

  const onChoose = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const chosen = new FormData(event.currentTarget).get("file");
    if (!(chosen instanceof File) || chosen.size === 0) {
      setFileError("Choose a CSV or Excel file.");
      return;
    }
    setFileError(null);
    preview.mutate(chosen, {
      onSuccess: (data) => {
        setFile(chosen);
        setRead(data);
        setMapping(data.suggestedMapping as Record<string, string>);
        setResult(null);
      },
    });
  };

  if (!read || !file) {
    return (
      <Form error={preview.error} className="flex flex-1 flex-col" onSubmit={onChoose}>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
          <Field id="import-file" label="File" required error={fileError}>
            <Input
              key={round}
              id="import-file"
              name="file"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              {...invalidProps("import-file", fileError)}
              onChange={() => setFileError(null)}
            />
          </Field>
          <div className="grid gap-1 text-sm text-muted-foreground">
            <p>
              The first row names the columns. You choose which column fills which field on the next step. A full name and a 10-digit mobile number are needed for every candidate.
            </p>
            <p>
              CSV (UTF-8) or Excel .xlsx, up to {CANDIDATE_IMPORT_MAX_MB} MB and {CANDIDATE_IMPORT_MAX_ROWS} candidates. A phone or email that another candidate already has, or that repeats in the file, is not imported.
            </p>
            <div>
              <Button type="button" variant="outline" size="sm" onClick={() => saveBlob(new Blob([TEMPLATE], { type: "text/csv" }), "candidates-template.csv")}>
                <Download /> Download template
              </Button>
            </div>
          </div>
          <FormErrorNote />
        </div>
        <SheetFooter className="sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={preview.isPending}>
            {preview.isPending ? "Reading…" : "Read file"}
          </Button>
        </SheetFooter>
      </Form>
    );
  }

  const mapped = (key: string) => mapping[key];
  const used = new Set([...Object.values(mapping), ...Object.values(customMapping)]);
  const submit = (validateOnly: boolean) => {
    const missing = CANDIDATE_IMPORT_FIELDS.filter((field) => field.required && !mapped(field.key));
    if (missing.length > 0) {
      setMappingError(`Choose a column for: ${missing.map((field) => field.label.toLowerCase()).join(", ")}.`);
      return;
    }
    if (mapped("consent") && !consentSource) {
      setMappingError("Choose how the consent in your file was given.");
      return;
    }
    if (vendor && !vendorAgreed) {
      setMappingError("Confirm the candidates agreed to be represented by this vendor.");
      return;
    }
    setMappingError(null);
    run.mutate(
      { file, mapping, customMapping, consentSource: mapped("consent") ? consentSource : undefined, validateOnly, vendorId: vendor?.id, requirementId: requirement?.id },
      {
        onSuccess: (data) => {
          setResult(data);
          toast.success(summary(data));
          if (!data.validateOnly) onImported?.();
        },
      },
    );
  };
  const imported = result !== null && !result.validateOnly;

  return (
    <Form error={run.error} className="flex flex-1 flex-col" onSubmit={(event) => event.preventDefault()}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <p className="text-sm">
          <span className="font-medium">{file.name}</span>
          <span className="text-muted-foreground">
            {" "}
            · {read.format === "XLSX" ? "Excel" : "CSV"} · {candidates(read.rowCount)}
          </span>
        </p>
        <fieldset className="grid gap-3" disabled={imported}>
          <legend className="mb-1 text-sm font-medium">Which column fills each field?</legend>
          {CANDIDATE_IMPORT_FIELDS.map((field) => {
            const sample = read.sample.map((row) => row[read.headers.indexOf(mapped(field.key) ?? "")] ?? "").filter(Boolean);
            return (
              <Field key={field.key} id={`map-${field.key}`} label={field.label} required={field.required} hint={sample.length > 0 ? `For example: ${sample.join(" · ")}` : undefined}>
                <Select
                  value={mapped(field.key) ?? SKIP}
                  onValueChange={(value) => {
                    setMapping((current) => {
                      const next = { ...current };
                      if (value === SKIP) delete next[field.key];
                      else next[field.key] = value;
                      return next;
                    });
                    setMappingError(null);
                    setResult(null);
                  }}
                >
                  <SelectTrigger id={`map-${field.key}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={SKIP}>{field.required ? "Choose a column" : "Do not import"}</SelectItem>
                    {read.headers.map((header, index) =>
                      header === "" || (used.has(header) && mapped(field.key) !== header) ? null : (
                        <SelectItem key={index} value={header}>
                          {header}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </Field>
            );
          })}
        </fieldset>
        {fields.data && fields.data.items.length > 0 && (
          <fieldset className="grid gap-3" disabled={imported}>
            <legend className="mb-1 text-sm font-medium">Custom fields (optional)</legend>
            {fields.data.items.map((field) => {
              const column = customMapping[field.id];
              const sample = read.sample.map((row) => row[read.headers.indexOf(column ?? "")] ?? "").filter(Boolean);
              return (
                <Field key={field.id} id={`map-custom-${field.id}`} label={field.label} hint={sample.length > 0 ? `For example: ${sample.join(" · ")}` : undefined}>
                  <Select
                    value={column ?? SKIP}
                    onValueChange={(value) => {
                      setCustomMapping((current) => {
                        const next = { ...current };
                        if (value === SKIP) delete next[field.id];
                        else next[field.id] = value;
                        return next;
                      });
                      setMappingError(null);
                      setResult(null);
                    }}
                  >
                    <SelectTrigger id={`map-custom-${field.id}`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SKIP}>Do not import</SelectItem>
                      {read.headers.map((header, index) =>
                        header === "" || (used.has(header) && column !== header) ? null : (
                          <SelectItem key={index} value={header}>
                            {header}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </Field>
              );
            })}
          </fieldset>
        )}
        {mapped("consent") && (
          <Field id="consent-source" label="How was the consent given?" required hint="Recorded with each “yes” in the consent column. A “no” or an empty cell records nothing.">
            <Select value={consentSource} onValueChange={(value) => setConsentSource(value)} disabled={imported}>
              <SelectTrigger id="consent-source" className="w-full">
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {CONSENT_SOURCES.map((source) => (
                  <SelectItem key={source} value={source}>
                    {CONSENT_SOURCE_LABEL[source]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Placement
          vendor={vendor}
          onVendor={(next) => {
            setVendor(next);
            setVendorAgreed(false);
            setMappingError(null);
            setResult(null);
          }}
          vendorAgreed={vendorAgreed}
          onVendorAgreed={(next) => {
            setVendorAgreed(next);
            setMappingError(null);
          }}
          requirement={requirement}
          onRequirement={(next) => {
            setRequirement(next);
            setResult(null);
          }}
          locked={imported}
        />
        {mappingError && (
          <p role="alert" className="text-sm text-danger">
            {mappingError}
          </p>
        )}
        <FormErrorNote />
        {result && <ImportResult result={result} headers={read.headers} />}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={imported ? onClose : reset}>
          {imported ? "Close" : "Choose another file"}
        </Button>
        {imported ? (
          <Button type="button" onClick={reset}>
            Import another file
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={run.isPending} onClick={() => submit(true)}>
              Check rows
            </Button>
            <Button type="button" disabled={run.isPending} onClick={() => submit(false)}>
              {run.isPending ? "Working…" : "Import candidates"}
            </Button>
          </>
        )}
      </SheetFooter>
    </Form>
  );
}

/** Optional extras for the whole file (T-985, D-944): the vendor the candidates came through, and a requirement to put them forward for. */
function Placement({
  vendor,
  onVendor,
  vendorAgreed,
  onVendorAgreed,
  requirement,
  onRequirement,
  locked,
}: {
  vendor: PickerOption | null;
  onVendor: (vendor: PickerOption | null) => void;
  vendorAgreed: boolean;
  onVendorAgreed: (agreed: boolean) => void;
  requirement: PickerOption | null;
  onRequirement: (requirement: PickerOption | null) => void;
  locked: boolean;
}) {
  const me = useCurrentUser();
  // Only people who can open Vendors may name one; the API enforces it (404 for anyone else).
  const vendorItem = findNavItem("vendors");
  const canPickVendor = vendorItem ? canAccess(me.role, vendorItem) : false;
  const search = useSettledSearch();
  const vendors = useImportVendorOptions(canPickVendor && !locked, search.q);
  return (
    <fieldset className="grid gap-4" disabled={locked}>
      <legend className="mb-1 text-sm font-medium">For every candidate in the file (optional)</legend>
      {canPickVendor && (
        <div className="grid gap-2">
          <OptionPicker
            id="import-vendor"
            label="Source vendor"
            required={false}
            placeholder="Search by name or code"
            selected={vendor}
            onSelect={onVendor}
            typed={search.typed}
            onType={search.setTyped}
            loadError={vendors.error}
            isPending={vendors.isPending}
            options={vendors.data?.items.map((v) => ({ id: v.id, title: v.name, detail: vendorCode(v.code) }))}
            emptyHint="No active vendor matches."
          />
          {vendor && (
            <>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input type="checkbox" checked={vendorAgreed} onChange={(e) => onVendorAgreed(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
                The candidates agreed to be represented by {vendor.title}.
              </label>
              <div>
                <Button type="button" variant="ghost" size="sm" onClick={() => onVendor(null)}>
                  Clear vendor
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      <div className="grid gap-2">
        <RequirementPicker required={false} selected={requirement} onSelect={onRequirement} />
        {requirement && (
          <div>
            <Button type="button" variant="ghost" size="sm" onClick={() => onRequirement(null)}>
              Clear requirement
            </Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Each added candidate is put forward for the requirement at Interested. A row it refuses is listed and not imported.</p>
      </div>
    </fieldset>
  );
}

function ImportResult({ result, headers }: { result: CandidateImportResult; headers: string[] }) {
  return (
    <section aria-live="polite" className="grid gap-3">
      <p className="text-sm font-medium">{summary(result)}</p>
      {result.submitted > 0 && <p className="text-sm text-muted-foreground">{candidates(result.submitted)} put forward for the requirement.</p>}
      {result.consentRecorded > 0 && <p className="text-sm text-muted-foreground">Consent recorded for {candidates(result.consentRecorded)}.</p>}
      {result.rejected.length > 0 && (
        <>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => saveBlob(new Blob([importErrorReport(headers, result.rejected)], { type: "text/csv;charset=utf-8" }), "candidate-import-errors.csv")}
            >
              <Download /> Download error report
            </Button>
          </div>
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
        </>
      )}
    </section>
  );
}
