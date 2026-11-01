"use client";

import { DEFAULT_PAGE_SIZE, TAX_REGIMES, TAX_REGIME_LABEL, type TaxRegime } from "@fa/shared";
import { Landmark, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { basisPointsToPercentText } from "@/lib/deductions";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { describeRebate, describeRuleChanges, describeSlabs, regimeLabel } from "@/lib/tax";
import { TaxRulesDialog } from "./tax-rules-dialog";
import { useSetPersonRegime, useTaxChanges, useTaxConfig, useTaxPeople, type TaxChange, type TaxRegimeRules } from "./tax-queries";

/**
 * Owner-only "TDS on salary" (T-751, D-134): the slabs, standard deduction, rebate and cess of each regime, and the regime
 * each person's salary is taxed under. The next payroll run reads them; issued payslips keep their TDS. The web never works
 * tax out: the payslip shows the API's TDS line.
 */
export function TaxSection() {
  const config = useTaxConfig();
  const [editing, setEditing] = useState<TaxRegime | null>(null);
  const editingRules = config.data?.regimes.find((r) => r.regime === editing) ?? null;
  return (
    <section aria-labelledby="tax-heading" className="grid gap-4">
      <div>
        <h2 id="tax-heading" className="text-xl font-semibold tracking-tight">
          TDS on salary
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Enter the tax rules for each regime. Each monthly payslip then takes TDS: the tax on the year&apos;s projected income, less the TDS already taken, spread over the months left. Nobody has TDS on a regime until its rules are entered. Weekly-paid staff have none.
        </p>
      </div>
      {config.error ? (
        <LoadError error={config.error} onRetry={() => void config.refetch()} />
      ) : config.isPending || !config.data ? (
        <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {config.data.regimes.map((rules) => (
            <RegimeCard key={rules.regime} rules={rules} onEdit={() => setEditing(rules.regime)} />
          ))}
        </div>
      )}
      <PeopleRegimes />
      <TaxLog />
      <TaxRulesDialog open={editing !== null} regime={editing ?? "NEW"} rules={editingRules} onOpenChange={(open) => !open && setEditing(null)} />
    </section>
  );
}

function RegimeCard({ rules, onEdit }: { rules: TaxRegimeRules; onEdit: () => void }) {
  const name = TAX_REGIME_LABEL[rules.regime];
  return (
    <article aria-label={name} className="grid content-start gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex items-center gap-2 font-medium">
          {name}
          {!rules.configured && <Badge variant="secondary">Not set up</Badge>}
        </h3>
        <Button variant="outline" size="sm" onClick={onEdit} aria-label={`${rules.configured ? "Edit" : "Set up"} ${name} rules`}>
          <Pencil /> {rules.configured ? "Edit" : "Set up"}
        </Button>
      </div>
      {rules.configured ? (
        <dl className="grid gap-1.5 text-sm">
          <Row label="Standard deduction" value={formatPaise(rules.standardDeductionPaise)} />
          <Row label="Rebate" value={describeRebate(rules)} />
          <Row label="Cess" value={`${basisPointsToPercentText(rules.cessBasisPoints)}%`} />
          <div className="grid gap-0.5">
            <dt className="text-muted-foreground">Slabs</dt>
            <dd>
              <ul className="grid gap-0.5">
                {describeSlabs(rules.slabs).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">No TDS for people on this regime.</p>
      )}
    </article>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}

function PeopleRegimes() {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const { data, error, isPending, refetch } = useTaxPeople(page, DEFAULT_PAGE_SIZE, q);
  useClampPage(data, setPage);
  const setRegime = useSetPersonRegime();
  return (
    <section aria-labelledby="tax-people-heading" className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="tax-people-heading" className="text-overline text-muted-foreground uppercase">
            Each person&apos;s regime
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">New regime unless you change it. It applies to payslips written after the change.</p>
        </div>
        <SearchBox
          value={q}
          onSearch={(next) => {
            setQ(next);
            setPage(1);
          }}
          placeholder="Search by name or email"
          label="Search people"
        />
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Landmark} title="No one found" hint="Try another name or email." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((person) => (
              <li key={person.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0 font-medium">{person.name}</span>
                <Select
                  value={person.taxRegime}
                  onValueChange={(regime) =>
                    setRegime.mutate(
                      { userId: person.id, regime: regime as TaxRegime },
                      { onSuccess: () => toast.success(`${person.name} is now on the ${regimeLabel(regime as TaxRegime).toLowerCase()}.`), onError: (err) => toast.error(errorMessage(err)) },
                    )
                  }
                >
                  <SelectTrigger className="w-40" aria-label={`Tax regime for ${person.name}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TAX_REGIMES.map((regime) => (
                      <SelectItem key={regime} value={regime}>
                        {TAX_REGIME_LABEL[regime]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
    </section>
  );
}

/** One change-log row as the lines a person reads. */
function describeChange(change: TaxChange): { title: string; lines: string[] } {
  if (change.kind === "PERSON_REGIME" && change.user && change.toRegime) {
    return { title: `${change.user.name}: regime`, lines: [change.fromRegime ? `${regimeLabel(change.fromRegime)} → ${regimeLabel(change.toRegime)}` : regimeLabel(change.toRegime)] };
  }
  const regime = change.regime ? regimeLabel(change.regime) : "Tax";
  return { title: `${regime}: rules`, lines: change.toRules ? describeRuleChanges(change.fromRules, change.toRules) : [] };
}

function TaxLog() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = useTaxChanges(page, DEFAULT_PAGE_SIZE);
  return (
    <section aria-labelledby="tax-log-heading" className="grid gap-3">
      <h3 id="tax-log-heading" className="text-overline text-muted-foreground uppercase">
        Change log
      </h3>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending || !data ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No changes yet. Entering rules or changing a person&apos;s regime shows here.</p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((change) => {
              const { title, lines } = describeChange(change);
              return (
                <li key={change.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                  <span className="font-medium">{title}</span>
                  {lines.map((line) => (
                    <span key={line} className="text-muted-foreground">
                      {line}
                    </span>
                  ))}
                  <span className="text-muted-foreground">
                    {change.changedBy.name} · {formatDateTimeWithYear(change.createdAt)}
                  </span>
                </li>
              );
            })}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
    </section>
  );
}
