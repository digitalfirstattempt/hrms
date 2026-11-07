"use client";

import {
  BUILDER_DATASETS,
  BUILDER_DATASET_LABEL,
  BUILDER_DATASET_PURPOSE,
  DATA_BACKUP_STATUS_LABEL,
  DATA_EXPORT_MAX_ROWS,
  DEFAULT_PAGE_SIZE,
  RESTORE_TEST_RESULT_LABEL,
  canManageAgencyRegistrations,
  type BuilderDataset,
} from "@fa/shared";
import { DatabaseBackup, Download, FileCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DateRangeFilter } from "@/components/patterns/date-filter";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate, formatDateTimeWithYear } from "@/lib/datetime";
import { saveBlob } from "@/lib/save-blob";
import { useCurrentUser } from "@/lib/session";
import { useDataBackups, useDataExports, useExportDataset, useRestoreTests, useRunBackup, useRunRestoreTest, type BackupScope, type DataBackup } from "./data-recovery-queries";

const sizeText = (bytes: number) => (bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);
const rowsText = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;

/**
 * Owner-only "Data export and recovery" (T-868, F-135, D-264 to D-266): export a dataset as CSV, take a backup, restore-test it,
 * and the history of each. The API reads, writes the files, compares and records every action; this only starts them and shows the result.
 */
export function DataRecoverySection() {
  // A platform backup copies every agency's data, so only the platform operator takes one (T-1500, D-781); every Owner backs up their own agency (T-1621, D-821).
  const platform = canManageAgencyRegistrations(useCurrentUser());
  return (
    <section aria-labelledby="recovery-heading" className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div>
        <h2 id="recovery-heading" className="text-xl font-semibold tracking-tight">
          Data export and recovery
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Download your records as a file, keep a backup of your agency{platform ? " (and of the whole platform)" : ""}, and check that a backup can be restored. Each of these is recorded in the audit trail.
        </p>
      </div>
      <ExportCard />
      <BackupsCard scope="AGENCY" />
      <TestsCard scope="AGENCY" />
      {platform && <BackupsCard scope="PLATFORM" />}
      {platform && <TestsCard scope="PLATFORM" />}
    </section>
  );
}

function ExportCard() {
  const [dataset, setDataset] = useState<BuilderDataset>(BUILDER_DATASETS[0]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const exportDataset = useExportDataset();
  const history = useDataExports(page, DEFAULT_PAGE_SIZE);

  const onExport = () =>
    exportDataset.mutate(
      { dataset, from: from || undefined, to: to || undefined },
      {
        onSuccess: (blob) => {
          saveBlob(blob, `${BUILDER_DATASET_LABEL[dataset].toLowerCase()}-${from || "all"}-to-${to || "today"}.csv`);
          toast.success("The export was downloaded and recorded.");
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-card p-4">
      <h3 className="text-base font-semibold">Export data</h3>
      <div className="grid gap-1.5 sm:max-w-xs">
        <label htmlFor="export-dataset" className="text-sm font-medium">
          What to export
        </label>
        <Select value={dataset} onValueChange={(v) => setDataset(v as BuilderDataset)}>
          <SelectTrigger id="export-dataset" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BUILDER_DATASETS.map((d) => (
              <SelectItem key={d} value={d}>
                {BUILDER_DATASET_LABEL[d]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{BUILDER_DATASET_PURPOSE[dataset]}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="max-w-full min-w-0 overflow-x-auto">
          <DateRangeFilter label="Days" fromLabel="Export from date" toLabel="Export to date" from={from} to={to} onFrom={setFrom} onTo={setTo} />
        </div>
        <Button onClick={onExport} disabled={exportDataset.isPending}>
          <Download /> {exportDataset.isPending ? "Preparing…" : "Download CSV"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Leave the days empty to export every row. A file holds at most {DATA_EXPORT_MAX_ROWS.toLocaleString("en-IN")} rows; choose fewer days if it is more.
      </p>
      <h4 className="mt-2 text-sm font-semibold">Export history</h4>
      {history.error ? (
        <LoadError error={history.error} onRetry={() => void history.refetch()} />
      ) : !history.data ? (
        <Skeleton className="h-16 rounded-lg" aria-busy="true" />
      ) : history.data.items.length === 0 ? (
        <EmptyState icon={Download} title="Nothing exported yet" hint="Each export is listed here with who made it." compact />
      ) : (
        <>
          <ul className="divide-y rounded-lg border">
            {history.data.items.map((item) => (
              <li key={item.id} className="flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 font-medium">
                  {BUILDER_DATASET_LABEL[item.dataset]}: <span className="tabular">{rowsText(item.rowCount)}</span>, {formatBusinessDate(item.from)} to {formatBusinessDate(item.to)}
                </p>
                <p className="tabular shrink-0 text-muted-foreground">
                  {item.byName} · {formatDateTimeWithYear(item.createdAt)}
                </p>
              </li>
            ))}
          </ul>
          <Pager page={history.data.page} pageSize={history.data.pageSize} total={history.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

function BackupsCard({ scope }: { scope: BackupScope }) {
  const agency = scope === "AGENCY";
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useDataBackups(scope, page, DEFAULT_PAGE_SIZE);
  const run = useRunBackup(scope);
  const test = useRunRestoreTest(scope);

  const onBackup = () =>
    run.mutate(undefined, {
      onSuccess: (backup) => (backup.status === "DONE" ? toast.success("The backup was taken.") : toast.error(backup.error ?? "The backup failed.")),
      onError: (err) => toast.error(errorMessage(err)),
    });
  const onTest = (backup: DataBackup) =>
    test.mutate(backup.id, {
      onSuccess: (done) => (done.result === "PASSED" ? toast.success("The restore test passed.") : toast.error("The restore test failed. See the list below.")),
      onError: (err) => toast.error(errorMessage(err)),
    });

  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">{agency ? "Your agency backups" : "Platform backups"}</h3>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {agency ? "A backup copies only your agency's records into one file on the server." : "A platform backup copies every table of every agency into one file on the server."} The file is not downloadable here: copy it off the server with your hosting tools. Passwords stay hashed and
            the field encryption key is never in it.
          </p>
        </div>
        <Button onClick={onBackup} disabled={run.isPending}>
          <DatabaseBackup /> {run.isPending ? "Backing up…" : "Back up now"}
        </Button>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-16 rounded-lg" aria-busy="true" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={DatabaseBackup} title="No backup yet" hint="Take the first one with Back up now." compact />
      ) : (
        <>
          <ul className="divide-y rounded-lg border">
            {data.items.map((backup) => (
              <li key={backup.id} className="flex flex-col gap-2 px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    {formatDateTimeWithYear(backup.createdAt)} · {DATA_BACKUP_STATUS_LABEL[backup.status]}
                  </p>
                  <p className="tabular break-words text-muted-foreground">
                    {backup.status === "DONE" && backup.rowCount !== null && backup.tableCount !== null && backup.sizeBytes !== null
                      ? `${rowsText(backup.rowCount)} in ${backup.tableCount} tables, ${sizeText(backup.sizeBytes)}`
                      : (backup.error ?? "Running")}
                    {" · "}
                    {backup.byName}
                    {backup.lastTest ? ` · Last restore test ${RESTORE_TEST_RESULT_LABEL[backup.lastTest.result].toLowerCase()} on ${formatDateTimeWithYear(backup.lastTest.at)}` : " · Not restore-tested"}
                  </p>
                </div>
                {backup.status === "DONE" && (
                  <Button variant="outline" size="sm" onClick={() => onTest(backup)} disabled={test.isPending}>
                    <FileCheck /> {test.isPending && test.variables === backup.id ? "Testing…" : "Test restore"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

function TestsCard({ scope }: { scope: BackupScope }) {
  const [page, setPage] = useState(1);
  const { data, error, refetch } = useRestoreTests(scope, page, DEFAULT_PAGE_SIZE);
  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl border bg-card p-4">
      <div>
        <h3 className="text-base font-semibold">{scope === "AGENCY" ? "Your agency restore tests" : "Platform restore tests"}</h3>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          A restore test reads a backup back into temporary tables, compares each table with what the backup recorded, and throws the temporary tables away. Your live data is never touched.
        </p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : !data ? (
        <Skeleton className="h-16 rounded-lg" aria-busy="true" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={FileCheck} title="No restore test yet" hint="Test a backup from the list above." compact />
      ) : (
        <>
          <ul className="divide-y rounded-lg border">
            {data.items.map((item) => (
              <li key={item.id} className="px-3 py-3 text-sm">
                <p className="font-medium">
                  {RESTORE_TEST_RESULT_LABEL[item.result]}: backup of {formatDateTimeWithYear(item.backupCreatedAt)}
                </p>
                <p className="tabular text-muted-foreground">
                  {item.tablesChecked} tables checked, {rowsText(item.rowsRestored)} restored · {item.byName} · {formatDateTimeWithYear(item.createdAt)}
                </p>
                {item.problems.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-destructive">
                    {item.problems.map((problem) => (
                      <li key={problem}>{problem}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
