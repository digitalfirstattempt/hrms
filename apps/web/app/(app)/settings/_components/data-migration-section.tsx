"use client";

import {
  CANDIDATE_IMPORT_MAX_MB,
  CANDIDATE_IMPORT_MAX_ROWS,
  CONSENT_SOURCE_LABEL,
  CONSENT_SOURCES,
  DATA_MIGRATION_ENTITIES,
  DATA_MIGRATION_ENTITY_LABEL,
  DATA_MIGRATION_FIELDS,
  DEFAULT_PAGE_SIZE,
  canMigrateData,
  type DataMigrationEntity,
} from "@fa/shared";
import { Download, FileInput } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { useCustomFields } from "@/lib/custom-field-list";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { saveBlob } from "@/lib/save-blob";
import { migrationTemplateHeaders, suggestCustomMapping } from "./data-migration-columns";
import { UndoRun } from "./data-migration-undo";
import { useMigrationReport, useMigrationRuns, useMigrationSummary, usePreviewMigration, useRunMigration, type MigrationPreview, type MigrationResult, type MigrationRow } from "./data-migration-queries";
import { migrationErrorReport, migrationTemplate } from "./data-migration-report";

const SKIP = "__skip__";
/** Rows of the result table shown at once; the report holds all of them. */
const ROWS_SHOWN = 50;

const rows = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;

/** What happened, in one line, for the toast and the result. */
function summaryText(result: MigrationResult) {
  const lead = result.validateOnly ? `${rows(result.created)} ready to import` : `${rows(result.created)} added`;
  const updated = result.updated > 0 ? `, ${result.updated} ${result.validateOnly ? "to fill" : "filled"}` : "";
  return `${lead}${updated}, ${result.skipped} skipped, ${result.failed} failed.`;
}

/**
 * Owner-only "Data migration" (T-870, F-137, D-342 to D-344): bring an export of an old CRM or ATS in as clients, jobs and
 * candidates, one file at a time, then check the reconciliation. The API reads, checks, writes and counts; this only walks
 * the steps (file, columns, dry run, import) and shows the result.
 */
export function DataMigrationSection() {
  return (
    <section aria-labelledby="migration-heading" className="grid gap-6">
      <div>
        <h2 id="migration-heading" className="text-xl font-semibold tracking-tight">
          Data migration
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Move records from your old CRM or ATS. Import clients first, then jobs, then candidates. Sending the same file again adds nothing twice, and nothing is ever deleted or
          overwritten. Every import is recorded in the audit trail.
        </p>
      </div>
      <ImportCard />
      <ReconciliationCard />
    </section>
  );
}

function ImportCard() {
  const preview = usePreviewMigration();
  const run = useRunMigration();
  const [entity, setEntity] = useState<DataMigrationEntity>("CLIENT");
  const [file, setFile] = useState<File | null>(null);
  const [read, setRead] = useState<MigrationPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  // The agency's own fields of this kind of record (T-2428): field id to the column that fills it.
  const custom = useCustomFields(entity).data?.items ?? [];
  const [customMapping, setCustomMapping] = useState<Record<string, string>>({});
  const [consentSource, setConsentSource] = useState("");
  // Update mode (T-1032, D-931): fill the blanks of records imported before. Clients and jobs only.
  const [updateExisting, setUpdateExisting] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [result, setResult] = useState<MigrationResult | null>(null);
  // Changing the key clears the file input, so a fixed file can be chosen again.
  const [round, setRound] = useState(0);
  const report = useMigrationReport();

  const fields = DATA_MIGRATION_FIELDS[entity];
  const reset = () => {
    setFile(null);
    setRead(null);
    setMapping({});
    setCustomMapping({});
    setResult(null);
    setMappingError(null);
    setUpdateExisting(false);
    setRound((n) => n + 1);
    preview.reset();
    run.reset();
  };

  const onChoose = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem("file");
    const chosen = input instanceof HTMLInputElement ? input.files?.[0] : undefined;
    if (!chosen || chosen.size === 0) {
      setFileError("Choose a CSV or Excel file.");
      return;
    }
    setFileError(null);
    preview.mutate(
      { entity, file: chosen },
      {
        onSuccess: (data) => {
          setFile(chosen);
          setRead(data);
          const suggested = data.suggestedMapping as Record<string, string>;
          setMapping(suggested);
          setCustomMapping(suggestCustomMapping(custom, data.headers, suggested));
          setResult(null);
        },
      },
    );
  };

  const mapped = (key: string): string | undefined => mapping[key];
  const used = new Set([...Object.values(mapping), ...Object.values(customMapping)]);
  /** The first cells of a chosen column, as the hint under its field. */
  const sampleOf = (header: string | undefined) => {
    const cells = (read?.sample ?? []).map((row) => row[read?.headers.indexOf(header ?? "") ?? -1] ?? "").filter(Boolean);
    return cells.length > 0 ? `For example: ${cells.join(" · ")}` : undefined;
  };
  const choose = (set: typeof setMapping, key: string, header: string | null) => {
    set((current) => {
      const next = { ...current };
      if (header === null) delete next[key];
      else next[key] = header;
      return next;
    });
    setMappingError(null);
    setResult(null);
  };
  const submit = (validateOnly: boolean) => {
    if (!file) return;
    const missing = fields.filter((field) => field.required && !mapped(field.key));
    if (missing.length > 0) {
      setMappingError(`Choose a column for: ${missing.map((field) => field.label.toLowerCase()).join(", ")}.`);
      return;
    }
    if (mapped("consent") && !consentSource) {
      setMappingError("Choose how the consent in your file was given.");
      return;
    }
    setMappingError(null);
    run.mutate(
      { entity, file, mapping, customMapping, consentSource: mapped("consent") ? consentSource : undefined, validateOnly, updateExisting: entity !== "CANDIDATE" && updateExisting },
      {
        onSuccess: (data) => {
          setResult(data);
          toast.success(summaryText(data));
        },
      },
    );
  };
  const imported = result !== null && !result.validateOnly;

  const onReport = (id: string) =>
    report.mutate(id, {
      onSuccess: (blob) => saveBlob(blob, `migration-${DATA_MIGRATION_ENTITY_LABEL[entity].toLowerCase()}-report.csv`),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <div className="grid gap-4 rounded-xl border bg-card p-4">
      <h3 className="text-base font-semibold">Import a file</h3>
      {!read || !file ? (
        <Form error={preview.error} className="grid gap-4" onSubmit={onChoose}>
          <div className="grid gap-4 sm:max-w-sm">
            <Field id="migration-entity" label="What is in the file">
              <Select value={entity} onValueChange={(value) => setEntity(value as DataMigrationEntity)}>
                <SelectTrigger id="migration-entity" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DATA_MIGRATION_ENTITIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {DATA_MIGRATION_ENTITY_LABEL[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="migration-file" label="File" required error={fileError}>
              <Input
                key={round}
                id="migration-file"
                name="file"
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                {...invalidProps("migration-file", fileError)}
                onChange={() => setFileError(null)}
              />
            </Field>
          </div>
          <div className="grid gap-1 text-sm text-muted-foreground">
            <p>
              The first row names the columns. Every row needs an id from the old system: it is how a second import knows what it has already brought in. You choose which column fills
              which field on the next step.
            </p>
            <p>
              CSV (UTF-8) or Excel .xlsx, up to {CANDIDATE_IMPORT_MAX_MB} MB and {CANDIDATE_IMPORT_MAX_ROWS} rows a file. Split a bigger export into several files and import them one after the
              other. Jobs name their client by the client&apos;s id in the old system, so import the clients file first. Records start with you unless you map a column with the email of the Manager (clients) or the owner (candidates) who should have them. A candidates file can also name a job (by its id in the old system) and a stage to put the candidate on that job; approve the imported jobs first, and a row with an unknown or closed job is not added.
            </p>
          </div>
          <FormErrorNote />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={preview.isPending}>
              {preview.isPending ? "Reading…" : "Read file"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => saveBlob(new Blob([migrationTemplate(migrationTemplateHeaders(fields, custom))], { type: "text/csv;charset=utf-8" }), `${DATA_MIGRATION_ENTITY_LABEL[entity].toLowerCase()}-template.csv`)}
            >
              <Download /> Download template
            </Button>
          </div>
        </Form>
      ) : (
        <Form error={run.error} className="grid gap-4" onSubmit={(event) => event.preventDefault()}>
          <p className="text-sm">
            <span className="font-medium">{file.name}</span>
            <span className="text-muted-foreground">
              {" "}
              · {DATA_MIGRATION_ENTITY_LABEL[entity]} · {read.format === "XLSX" ? "Excel" : "CSV"} · {rows(read.rowCount)}
            </span>
          </p>
          <fieldset className="grid gap-3 sm:max-w-xl" disabled={imported}>
            <legend className="mb-1 text-sm font-medium">Which column fills each field?</legend>
            {fields.map((field) => {
              return (
                <Field key={field.key} id={`migration-map-${field.key}`} label={field.label} required={field.required} hint={sampleOf(mapped(field.key))}>
                  <ColumnSelect
                    id={`migration-map-${field.key}`}
                    empty={field.required ? "Choose a column" : "Do not import"}
                    headers={read.headers}
                    used={used}
                    value={mapped(field.key)}
                    onChange={(header) => choose(setMapping, field.key, header)}
                  />
                </Field>
              );
            })}
          </fieldset>
          {custom.length > 0 && (
            <fieldset className="grid gap-3 sm:max-w-xl" disabled={imported}>
              <legend className="mb-1 text-sm font-medium">Custom fields (optional)</legend>
              {custom.map((field) => (
                <Field key={field.id} id={`migration-custom-${field.id}`} label={field.label} hint={sampleOf(customMapping[field.id])}>
                  <ColumnSelect
                    id={`migration-custom-${field.id}`}
                    empty="Do not import"
                    headers={read.headers}
                    used={used}
                    value={customMapping[field.id]}
                    onChange={(header) => choose(setCustomMapping, field.id, header)}
                  />
                </Field>
              ))}
            </fieldset>
          )}
          {mapped("consent") && (
            <div className="sm:max-w-xl">
              <Field id="migration-consent" label="How was the consent given?" required hint="Recorded with each “yes” in the consent column. A “no” or an empty cell records nothing.">
                <Select value={consentSource} onValueChange={setConsentSource} disabled={imported}>
                  <SelectTrigger id="migration-consent" className="w-full">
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
            </div>
          )}
          {entity !== "CANDIDATE" && (
            <div className="sm:max-w-xl">
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  name="updateExisting"
                  className="mt-0.5 size-4 accent-primary"
                  checked={updateExisting}
                  disabled={imported}
                  onChange={(event) => {
                    setUpdateExisting(event.target.checked);
                    setResult(null);
                  }}
                />
                <span>
                  Fill blanks of records imported before
                  <span className="block text-xs text-muted-foreground">
                    For an id you sent earlier, only empty fields are filled from this file. A field that already has a value is never changed, and an empty cell clears nothing. Left off, such rows are skipped.
                  </span>
                </span>
              </label>
            </div>
          )}
          {mappingError && (
            <p role="alert" className="text-sm text-danger">
              {mappingError}
            </p>
          )}
          <FormErrorNote />
          {result && <ResultView result={result} headers={read.headers} onReport={onReport} reporting={report.isPending} />}
          <div className="flex flex-wrap gap-2">
            {imported ? (
              <Button type="button" onClick={reset}>
                Import another file
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={reset}>
                  Choose another file
                </Button>
                <Button type="button" variant="outline" disabled={run.isPending} onClick={() => submit(true)}>
                  Check rows (dry run)
                </Button>
                <Button type="button" disabled={run.isPending} onClick={() => submit(false)}>
                  {run.isPending ? "Working…" : `Import ${DATA_MIGRATION_ENTITY_LABEL[entity].toLowerCase()}`}
                </Button>
              </>
            )}
          </div>
        </Form>
      )}
    </div>
  );
}

/** Which column of the file fills one field: a header another field uses is not offered; `empty` stands for none. */
function ColumnSelect({ id, empty, headers, used, value, onChange }: { id: string; empty: string; headers: readonly string[]; used: ReadonlySet<string>; value: string | undefined; onChange: (header: string | null) => void }) {
  return (
    <Select value={value ?? SKIP} onValueChange={(next) => onChange(next === SKIP ? null : next)}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={SKIP}>{empty}</SelectItem>
        {headers.map((header, index) =>
          header === "" || (used.has(header) && value !== header) ? null : (
            <SelectItem key={index} value={header}>
              {header}
            </SelectItem>
          ),
        )}
      </SelectContent>
    </Select>
  );
}

const OUTCOME_STYLE = { CREATED: "text-success", UPDATED: "text-success", SKIPPED: "text-muted-foreground", FAILED: "text-danger" } as const;
/** Failed rows first, so a long file never hides one behind the created rows. */
const OUTCOME_ORDER = { FAILED: 0, SKIPPED: 1, UPDATED: 2, CREATED: 3 } as const;
const OUTCOME_WORD = { CREATED: "Created", UPDATED: "Updated", SKIPPED: "Skipped", FAILED: "Failed" } as const;

function ResultView({ result, headers, onReport, reporting }: { result: MigrationResult; headers: string[]; onReport: (id: string) => void; reporting: boolean }) {
  // With an owner column mapped, every row is listed so the Owner sees who each record would start with (T-1029); otherwise only the rows that were not added.
  const hasPerson = result.rows.some((row) => row.person !== "");
  const listed = hasPerson ? [...result.rows].sort((a, b) => OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome]) : result.rows.filter((row) => row.outcome !== "CREATED");
  const showUpdated = result.updated > 0 || result.rows.some((row) => row.outcome === "UPDATED");
  const shown = listed.slice(0, ROWS_SHOWN);
  const failed = result.rows.filter((row) => row.outcome === "FAILED");
  return (
    <section aria-live="polite" className="grid gap-3">
      <p className="text-sm font-medium">{result.validateOnly ? "Dry run: nothing was added." : "Import finished."}</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label="Source rows" value={result.total} />
        <Tile label={result.validateOnly ? "Would be added" : "Added"} value={result.created} />
        {showUpdated && <Tile label={result.validateOnly ? "Blanks to fill" : "Blanks filled"} value={result.updated} />}
        <Tile label="Skipped" value={result.skipped} />
        <Tile label="Failed" value={result.failed} />
      </dl>
      {result.warnings.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-warning">
          {result.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {result.created} + {showUpdated ? `${result.updated} + ` : ""}{result.skipped} + {result.failed} = {result.total}. A skipped row was imported before{showUpdated ? " and had nothing blank to fill" : ""}.
      </p>
      <div className="flex flex-wrap gap-2">
        {result.runId ? (
          <Button type="button" variant="outline" size="sm" disabled={reporting} onClick={() => onReport(result.runId as string)}>
            <Download /> Download reconciliation report
          </Button>
        ) : (
          failed.length > 0 && (
            <Button type="button" variant="outline" size="sm" onClick={() => saveBlob(new Blob([migrationErrorReport(headers, failed)], { type: "text/csv;charset=utf-8" }), "migration-errors.csv")}>
              <Download /> Download error report
            </Button>
          )
        )}
      </div>
      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline text-right uppercase">Row</TableHead>
                <TableHead className="text-overline uppercase">Id</TableHead>
                <TableHead className="text-overline uppercase">Result</TableHead>
                {hasPerson && <TableHead className="text-overline uppercase">{result.entity === "CLIENT" ? "Manager" : "Owner"}</TableHead>}
                <TableHead className="text-overline uppercase">Why</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row: MigrationRow) => (
                <TableRow key={row.row}>
                  <TableCell className="tabular text-right">{row.row}</TableCell>
                  <TableCell className="font-mono text-xs whitespace-nowrap">{row.externalId || <span className="text-muted-foreground">—</span>}</TableCell>
                  <TableCell className={OUTCOME_STYLE[row.outcome]}>{OUTCOME_WORD[row.outcome]}</TableCell>
                  {hasPerson && <TableCell className="whitespace-nowrap">{row.person || <span className="text-muted-foreground">{row.outcome === "CREATED" ? "Owner (you)" : "—"}</span>}</TableCell>}
                  <TableCell className="min-w-56 whitespace-normal">{row.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {listed.length > shown.length && (
        <p className="text-xs text-muted-foreground">
          Showing the first {ROWS_SHOWN} of {listed.length} {hasPerson ? "rows" : "rows that were not added"}. The report lists every row.
        </p>
      )}
    </section>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular text-lg font-semibold">{value}</dd>
    </div>
  );
}

function ReconciliationCard() {
  const summary = useMigrationSummary();
  const [page, setPage] = useState(1);
  const runs = useMigrationRuns(page, DEFAULT_PAGE_SIZE);
  const report = useMigrationReport();
  const canUndo = canMigrateData(useCurrentUser().role);
  const onReport = (id: string, name: string) =>
    report.mutate(id, {
      onSuccess: (blob) => saveBlob(blob, `migration-${name.toLowerCase()}-report.csv`),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <div className="grid gap-3 rounded-xl border bg-card p-4">
      <div>
        <h3 className="text-base font-semibold">Reconciliation</h3>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          For each kind of record: the rows you sent, what was added, skipped (already imported) and failed, and how many ids from the old system are now linked to a record here. A row sent
          again counts each time it is sent; Linked counts each id once.
        </p>
      </div>
      {summary.error ? (
        <LoadError error={summary.error} onRetry={() => void summary.refetch()} />
      ) : !summary.data ? (
        <Skeleton className="h-24 rounded-lg" aria-busy="true" />
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Records</TableHead>
                <TableHead className="text-overline text-right uppercase">Imports</TableHead>
                <TableHead className="text-overline text-right uppercase">Source rows</TableHead>
                <TableHead className="text-overline text-right uppercase">Added</TableHead>
                <TableHead className="text-overline text-right uppercase">Skipped</TableHead>
                <TableHead className="text-overline text-right uppercase">Failed</TableHead>
                <TableHead className="text-overline text-right uppercase">Linked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.data.items.map((item) => (
                <TableRow key={item.entity}>
                  <TableCell className="font-medium">{DATA_MIGRATION_ENTITY_LABEL[item.entity]}</TableCell>
                  <TableCell className="tabular text-right">{item.runs}</TableCell>
                  <TableCell className="tabular text-right">{item.sourceRows}</TableCell>
                  <TableCell className="tabular text-right">{item.created}</TableCell>
                  <TableCell className="tabular text-right">{item.skipped}</TableCell>
                  <TableCell className="tabular text-right">{item.failed}</TableCell>
                  <TableCell className="tabular text-right font-medium">{item.linked}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <h4 className="mt-2 text-sm font-semibold">Import history</h4>
      {runs.error ? (
        <LoadError error={runs.error} onRetry={() => void runs.refetch()} />
      ) : !runs.data ? (
        <Skeleton className="h-16 rounded-lg" aria-busy="true" />
      ) : runs.data.items.length === 0 ? (
        <EmptyState icon={FileInput} title="Nothing imported yet" hint="Each import is listed here with its report." compact />
      ) : (
        <>
          <ul className="divide-y rounded-lg border">
            {runs.data.items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2 px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium break-words">
                    {DATA_MIGRATION_ENTITY_LABEL[item.entity]}: {item.fileName || "file"}
                    {item.incomplete && <span className="ml-2 text-danger">Incomplete: stopped early</span>}
                  </p>
                  <p className="tabular text-muted-foreground">
                    {item.sourceRows} rows: {item.created} added, {item.skipped} skipped, {item.failed} failed · {item.byName} · {formatDateTimeWithYear(item.createdAt)}
                  </p>
                  {item.people.length > 0 && (
                    <p className="text-muted-foreground break-words">
                      {item.entity === "CLIENT" ? "Managers" : "Owners"}: {item.people.join(", ")}
                    </p>
                  )}
                  {item.detailsPurgedAt && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">Details purged</span> {formatDateTimeWithYear(item.detailsPurgedAt)}: the row-by-row results are cleared. The counts and the records stay, and the report shows the counts only.
                    </p>
                  )}
                  {item.undoneAt && (
                    <p className="mt-1 text-xs">
                      <span className="font-medium">Undone</span>: {item.undoneRows} {item.undoneRows === 1 ? "record" : "records"} archived · {item.undoneBy} · {formatDateTimeWithYear(item.undoneAt)}
                      <span className="block break-words text-muted-foreground">{item.undoneReason}</span>
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {canUndo && <UndoRun run={item} standing={item.undoneAt === null} />}
                  <Button variant="outline" size="sm" disabled={report.isPending} onClick={() => onReport(item.id, DATA_MIGRATION_ENTITY_LABEL[item.entity])}>
                    <Download /> Report
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <Pager page={runs.data.page} pageSize={runs.data.pageSize} total={runs.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
