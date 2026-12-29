"use client";

import {
  COST_CENTRE_MAX,
  MAX_BILLING_SITES,
  SITE_ADDRESS_MAX,
  SITE_BILLING_MODE_LABEL,
  SITE_BILLING_MODES,
  SITE_NAME_MAX,
  SITE_TAX_TREATMENT_LABEL,
  SITE_TAX_TREATMENTS,
  siteKeyOf,
  type SiteBillingMode,
  type SiteTaxTreatment,
} from "@fa/shared";
import { History, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { gstinField } from "@/lib/contact-fields";
import { formatDateTimeWithYear, formatMonth } from "@/lib/datetime";
import { basisPointsToPercentInput, formatPaise, paiseToRupeeInput, percentInputToBasisPoints, rupeeInputToPaise } from "@/lib/money";
import { useSetSiteBilling, useSiteBilling, useSiteBillingChanges, type SiteBilling, type SiteBillingChange } from "./site-billing-queries";

/** A site's own rate (T-2074, D-2231): none (the contract price), a monthly fee per head or a percentage. */
type RateKind = "CONTRACT" | "PER_HEAD" | "PERCENT";
type Row = {
  key: number;
  site: string;
  costCentre: string;
  gstin: string;
  address: string;
  taxTreatment: SiteTaxTreatment;
  rateKind: RateKind;
  rate: string;
  /** YYYY-MM the rate applies from (T-2111, D-2381); empty = the saved start (none = every month). */
  rateFrom: string;
};

const RATE_KIND_LABEL: Record<RateKind, string> = {
  CONTRACT: "Contract price",
  PER_HEAD: "Own fee per head (₹ a month)",
  PERCENT: "Own markup or margin (%)",
};

/** A saved site's rate as the form shows it. */
function rateOf(s: { ratePaise: number | null; rateBasisPoints: number | null }): Pick<Row, "rateKind" | "rate"> {
  if (s.ratePaise !== null) return { rateKind: "PER_HEAD", rate: paiseToRupeeInput(s.ratePaise) };
  if (s.rateBasisPoints !== null) return { rateKind: "PERCENT", rate: basisPointsToPercentInput(s.rateBasisPoints) };
  return { rateKind: "CONTRACT", rate: "" };
}

/** "₹3,000 per head", "12.5%", or null for the contract price. */
function rateText(s: { ratePaise: number | null; rateBasisPoints: number | null }): string | null {
  if (s.ratePaise !== null) return `${formatPaise(s.ratePaise)} per head`;
  if (s.rateBasisPoints !== null) return `${basisPointsToPercentInput(s.rateBasisPoints)}%`;
  return null;
}

const MODE_HINT: Record<SiteBillingMode, string> = {
  CONSOLIDATED: "One staffing invoice a month covers every site, with a line for each.",
  PER_SITE: "Each site gets its own staffing invoice for the month, with its own cost centre and tax place. The sites add up to the one invoice's total.",
};

/** "from October 2026", or "" for a rate that applies to every month. */
const fromText = (month: string | null | undefined) => (month ? ` from ${formatMonth(month)}` : "");

function changeText(c: SiteBillingChange): string {
  if (c.action === "MODE_SET") return `Billing set to "${SITE_BILLING_MODE_LABEL[c.toMode ?? "CONSOLIDATED"].toLowerCase()}"`;
  if (c.action === "SITE_REMOVED") return `${c.site}: details removed`;
  const base = `${c.site}: cost centre ${c.fromCostCentre ?? "none"} to ${c.toCostCentre ?? "none"}, GSTIN ${c.fromGstin ?? "client's"} to ${c.toGstin ?? "client's"}`;
  const label = (t: SiteTaxTreatment | null | undefined) => (t ? SITE_TAX_TREATMENT_LABEL[t] : SITE_TAX_TREATMENT_LABEL.STANDARD).toLowerCase();
  const tax = c.fromTaxTreatment === c.toTaxTreatment ? "" : `, tax treatment ${label(c.fromTaxTreatment)} to ${label(c.toTaxTreatment)}`;
  const from = rateText({ ratePaise: c.fromRatePaise, rateBasisPoints: c.fromRateBasisPoints }) ?? "contract price";
  const to = rateText({ ratePaise: c.toRatePaise, rateBasisPoints: c.toRateBasisPoints }) ?? "contract price";
  const rate = from === to && c.fromRateFrom === c.toRateFrom ? "" : `, rate ${from}${fromText(c.fromRateFrom)} to ${to}${fromText(c.toRateFrom)}`;
  return `${base}${tax}${rate}`;
}

function SiteForm({ clientId, current, onDone }: { clientId: string; current: SiteBilling; onDone: () => void }) {
  const set = useSetSiteBilling(clientId);
  const [mode, setMode] = useState<SiteBillingMode>(current.mode);
  const [rows, setRows] = useState<Row[]>(
    current.sites.map((s, i) => ({ key: i, site: s.site, costCentre: s.costCentre ?? "", gstin: s.gstin ?? "", address: s.address ?? "", taxTreatment: s.taxTreatment, ...rateOf(s), rateFrom: s.rateFrom ?? "" })),
  );
  const [rateErrors, setRateErrors] = useState<Record<number, string>>({});
  const [gstinErrors, setGstinErrors] = useState<Record<number, string>>({});
  const [nextKey, setNextKey] = useState(current.sites.length);
  const edit = (key: number, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The rate in rupees or percent on screen, paise or basis points to the API; the API checks it fits the fee model.
    const errors: Record<number, string> = {};
    const gstinWrong: Record<number, string> = {};
    // The API compares a site's GSTIN with the one stored under the same site name, so this does too (T-2441b).
    const savedGstins = new Map(current.sites.map((s) => [siteKeyOf(s.site), s.gstin]));
    const sites = rows.map((r) => {
      const paise = r.rateKind === "PER_HEAD" ? rupeeInputToPaise(r.rate) : null;
      const basisPoints = r.rateKind === "PERCENT" ? percentInputToBasisPoints(r.rate) : null;
      if (r.rateKind === "PER_HEAD" && (paise === null || paise === undefined)) errors[r.key] = "Enter the fee per head in rupees, such as 3,000.";
      if (r.rateKind === "PERCENT" && basisPoints === null) errors[r.key] = "Enter the percentage, such as 8.5.";
      const typed = r.gstin.trim() ? gstinField(r.gstin, savedGstins.get(siteKeyOf(r.site)) ?? null) : null;
      if (typed?.problem) gstinWrong[r.key] = typed.problem;
      return {
        site: r.site,
        costCentre: r.costCentre.trim() || null,
        gstin: typed?.gstin ?? null,
        address: r.address.trim() || null,
        taxTreatment: mode === "PER_SITE" ? r.taxTreatment : "STANDARD",
        ratePaise: paise ?? null,
        rateBasisPoints: basisPoints,
        ...(r.rateFrom ? { rateFrom: r.rateFrom } : {}),
      };
    });
    setRateErrors(errors);
    setGstinErrors(gstinWrong);
    if (Object.keys(errors).length > 0 || Object.keys(gstinWrong).length > 0) return;
    set.mutate(
      { mode, sites },
      {
        onSuccess: () => {
          toast.success("Site billing saved.");
          onDone();
        },
      },
    );
  };

  return (
    <Form error={set.error} onSubmit={onSubmit} aria-label="Billing by site" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border bg-muted/40 p-3">
      <Field id="siteBillingMode" label="Invoices" hint={MODE_HINT[mode]}>
        <Select value={mode} onValueChange={(v) => setMode(v === "PER_SITE" ? "PER_SITE" : "CONSOLIDATED")}>
          <SelectTrigger id="siteBillingMode" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SITE_BILLING_MODES.map((m) => (
              <SelectItem key={m} value={m}>
                {SITE_BILLING_MODE_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Site details</legend>
        <p className="text-xs text-muted-foreground">
          Name a site as it is written on the deployments (capitals and extra spaces do not matter). Leave the GSTIN and address empty to use the client&apos;s.
        </p>
        {rows.map((row, i) => (
          <div key={row.key} className="grid gap-2 rounded-lg border bg-card p-2">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
              <Field id={`site-${row.key}`} name={`sites.${i}.site`} label="Site" required>
                <Input id={`site-${row.key}`} value={row.site} maxLength={SITE_NAME_MAX} onChange={(e) => edit(row.key, { site: e.target.value })} />
              </Field>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${row.site || "site"}`} onClick={() => setRows(rows.filter((r) => r.key !== row.key))}>
                <Trash2 />
              </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field id={`cc-${row.key}`} name={`sites.${i}.costCentre`} label="Cost centre">
                <Input id={`cc-${row.key}`} value={row.costCentre} maxLength={COST_CENTRE_MAX} onChange={(e) => edit(row.key, { costCentre: e.target.value })} />
              </Field>
              <Field id={`gstin-${row.key}`} name={`sites.${i}.gstin`} label="Site GSTIN" error={gstinErrors[row.key]}>
                <Input id={`gstin-${row.key}`} className="font-mono uppercase" value={row.gstin} maxLength={15} onChange={(e) => edit(row.key, { gstin: e.target.value })} />
              </Field>
            </div>
            {mode === "PER_SITE" && (
              <Field id={`tax-${row.key}`} name={`sites.${i}.taxTreatment`} label="Tax treatment" hint={row.taxTreatment === "STANDARD" ? undefined : "No GST is charged on this site's invoice; the PDF says why."}>
                <Select value={row.taxTreatment} onValueChange={(v) => edit(row.key, { taxTreatment: SITE_TAX_TREATMENTS.find((t) => t === v) ?? "STANDARD" })}>
                  <SelectTrigger id={`tax-${row.key}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SITE_TAX_TREATMENTS.map((t) => (
                      <SelectItem key={t} value={t}>
                        {SITE_TAX_TREATMENT_LABEL[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <Field id={`rate-kind-${row.key}`} label="Rate" hint={row.rateKind === "CONTRACT" ? "This site is billed at the contract price." : "Replaces the contract price for this site on staffing invoices."}>
                <Select value={row.rateKind} onValueChange={(v) => edit(row.key, { rateKind: v === "PER_HEAD" || v === "PERCENT" ? v : "CONTRACT", rate: "" })}>
                  <SelectTrigger id={`rate-kind-${row.key}`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(RATE_KIND_LABEL) as RateKind[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        {RATE_KIND_LABEL[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {row.rateKind !== "CONTRACT" && (
                <Field id={`rate-${row.key}`} name={row.rateKind === "PER_HEAD" ? `sites.${i}.ratePaise` : `sites.${i}.rateBasisPoints`} label={row.rateKind === "PER_HEAD" ? "Fee per head (₹)" : "Percentage (%)"} required error={rateErrors[row.key]}>
                  <Input id={`rate-${row.key}`} className="tabular" inputMode="decimal" autoComplete="off" value={row.rate} onChange={(e) => edit(row.key, { rate: e.target.value })} />
                </Field>
              )}
              <Field
                id={`rate-from-${row.key}`}
                name={`sites.${i}.rateFrom`}
                label="Rate applies from"
                hint="A later month keeps the old rate for the months before it. Empty keeps the saved start (every month when none)."
              >
                <Input id={`rate-from-${row.key}`} type="month" value={row.rateFrom} onChange={(e) => edit(row.key, { rateFrom: e.target.value })} />
              </Field>
            </div>
            <Field id={`address-${row.key}`} name={`sites.${i}.address`} label="Billing address">
              <Input id={`address-${row.key}`} value={row.address} maxLength={SITE_ADDRESS_MAX} onChange={(e) => edit(row.key, { address: e.target.value })} />
            </Field>
          </div>
        ))}
        {rows.length < MAX_BILLING_SITES && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => {
              setRows([...rows, { key: nextKey, site: "", costCentre: "", gstin: "", address: "", taxTreatment: "STANDARD", rateKind: "CONTRACT", rate: "", rateFrom: "" }]);
              setNextKey(nextKey + 1);
            }}
          >
            <Plus /> Add site
          </Button>
        )}
      </fieldset>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={set.isPending}>
          {set.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </Form>
  );
}

function Changes({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useSiteBillingChanges(clientId, page, true);
  if (error) return <LoadError error={error} compact />;
  if (isPending) return <Skeleton className="h-10" />;
  if (data.total === 0) return <p className="text-xs text-muted-foreground">No changes yet.</p>;
  return (
    <>
      <ul className="grid gap-2">
        {data.items.map((c) => (
          <li key={c.id} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
            <span className="break-words font-medium">{changeText(c)}</span>
            <span className="text-muted-foreground">
              {c.changedBy.name} · {formatDateTimeWithYear(c.createdAt)}
            </span>
          </li>
        ))}
      </ul>
      {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  );
}

/**
 * How a payroll staffing client's month is invoiced and what each site's invoice carries (T-910, F-177, D-405 to D-407):
 * one invoice for every site or one per site, and per site a cost centre, a GSTIN, a billing address and its own rate (T-2074). The Owner writes
 * (`isOwner`); Manager and Accounts read. The web decides nothing: the API picks the invoice and works out the tax.
 */
export function SiteBillingSection({ clientId, isOwner }: { clientId: string; isOwner: boolean }) {
  const { data, isPending, error } = useSiteBilling(clientId);
  const [editing, setEditing] = useState(false);
  const [showChanges, setShowChanges] = useState(false);

  return (
    <section aria-labelledby="client-site-billing" className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h4 id="client-site-billing" className="text-sm font-medium">
          Billing by site
        </h4>
        {isOwner && !editing && data && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil /> Edit
          </Button>
        )}
      </div>
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-10" />
      ) : editing ? (
        <SiteForm clientId={clientId} current={data} onDone={() => setEditing(false)} />
      ) : (
        <>
          <p className="text-sm">{SITE_BILLING_MODE_LABEL[data.mode]}</p>
          {data.warning && (
            <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs">
              {data.warning}
            </p>
          )}
          {data.sites.length === 0 ? (
            <p className="text-xs text-muted-foreground">No site details saved. Invoices use the client&apos;s GSTIN and address and print no cost centre.</p>
          ) : (
            <ul className="grid gap-2">
              {data.sites.map((s) => (
                <li key={s.site} className="grid gap-0.5 rounded-md border px-3 py-2 text-xs">
                  <span className="font-medium">{s.site}</span>
                  <span className="text-muted-foreground">
                    Cost centre {s.costCentre ?? "none"} · GSTIN <span className="font-mono">{s.gstin ?? "client's"}</span> · {SITE_TAX_TREATMENT_LABEL[s.taxTreatment]} · Rate{" "}
                    <span className="tabular">{rateText(s) ?? "contract price"}</span>
                    {fromText(s.rateFrom)}
                  </span>
                  {s.earlierRates.length > 0 && (
                    <span className="text-muted-foreground">
                      Earlier:{" "}
                      {s.earlierRates.map((e, k) => (
                        <span key={e.fromMonth ?? "start"}>
                          {k > 0 && " · "}
                          <span className="tabular">{rateText(e) ?? "contract price"}</span>
                          {e.fromMonth ? fromText(e.fromMonth) : " at first"}
                        </span>
                      ))}
                    </span>
                  )}
                  {s.address && <span className="break-words text-muted-foreground">{s.address}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">{MODE_HINT[data.mode]} The client&apos;s minimum billing is charged once, on the invoice that completes the month.</p>
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" aria-expanded={showChanges} onClick={() => setShowChanges((v) => !v)}>
            <History /> {showChanges ? "Hide site billing history" : "Site billing history"}
          </Button>
          {showChanges && <Changes clientId={clientId} />}
        </>
      )}
    </section>
  );
}
