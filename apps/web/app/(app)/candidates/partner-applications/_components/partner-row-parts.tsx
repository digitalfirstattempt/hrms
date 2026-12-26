import { APPLICATION_CALL_STATUSES, APPLICATION_CALL_STATUS_LABEL, APPLICATION_CALL_STATUS_NONE, type ApplicationCallStatusFilter } from "@fa/shared";
import { Phone } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { components } from "@/lib/api/schema";
import type { CandidateField } from "@/lib/candidate-fields";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { formatExperience } from "@/lib/experience";
import { formatPaise } from "@/lib/money";
import { CustomValueDetails } from "../../_components/custom-value-columns";

// What the two views of Partner applications draw alike (T-2543): a candidate on a job and one with no job yet.

type PartnerProfileFields = components["schemas"]["PartnerCandidateDetails"];
type Picked = { pickedBy: { name: string } | null; pickedAt: string | null };

const ALL = "all";

/** The call status filter (`?call=`); `null` is any status. */
export function CallStatusFilter({ value, onChange }: { value: ApplicationCallStatusFilter | undefined; onChange: (value: string | null) => void }) {
  return (
    <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
      <SelectTrigger className="w-44" aria-label="Filter by call status">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>Any call status</SelectItem>
        {APPLICATION_CALL_STATUSES.map((s) => (
          <SelectItem key={s} value={s}>
            {APPLICATION_CALL_STATUS_LABEL[s]}
          </SelectItem>
        ))}
        <SelectItem value={APPLICATION_CALL_STATUS_NONE}>Not called yet</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** Who picked the row (the first person to log a call) and when, or "Not picked". */
export function PickedText({ row }: { row: Picked }) {
  if (!row.pickedBy) return <span className="text-muted-foreground">Not picked</span>;
  return (
    <span className="block">
      <span className="block">{row.pickedBy.name}</span>
      {row.pickedAt && <span className="block text-xs text-muted-foreground">{formatDateTimeWithYear(row.pickedAt)}</span>}
    </span>
  );
}

/** The candidate's profile (T-2481, Book1 Partner application sheet): place, qualification, industry and experience, then company and CTC. */
export function profileLines(p: PartnerProfileFields | undefined | null): string[] {
  if (!p) return [];
  const about = [p.location, p.qualification, p.industry, formatExperience(p.experienceMonths)].filter(Boolean).join(" · ");
  const work = [p.currentCompany, p.currentCtcPaise === null ? null : `CTC ${formatPaise(p.currentCtcPaise)}`].filter(Boolean).join(" · ");
  return [about, work].filter((line) => line !== "");
}

export function ProfileText({ profile }: { profile: PartnerProfileFields | undefined | null }) {
  const lines = profileLines(profile);
  if (lines.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block">
      {lines.map((line) => (
        <span key={line} className="block break-words">
          {line}
        </span>
      ))}
    </span>
  );
}

/** The candidate's number, tap to call (T-2502): the recruiter put on the job calls the candidate from this row. */
export function PhoneLink({ phone }: { phone: string }) {
  return (
    <a href={`tel:${phone}`} className="tabular inline-flex items-center gap-1 hover:underline">
      <Phone className="size-3.5 text-muted-foreground" aria-hidden />
      {phone}
    </a>
  );
}

/** The candidate's profile with labels, in the open row (T-2481). */
export function PartnerProfile({ profile: p, fields }: { profile: PartnerProfileFields | undefined | null; fields: readonly CandidateField[] }) {
  return (
    <dl className="mb-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Number</dt>
      <dd>{p ? <PhoneLink phone={p.phone} /> : "—"}</dd>
      <dt className="text-muted-foreground">Location</dt>
      <dd className="break-words">{p?.location ?? "—"}</dd>
      <dt className="text-muted-foreground">Qualification</dt>
      <dd className="break-words">{p?.qualification ?? "—"}</dd>
      <dt className="text-muted-foreground">Industry</dt>
      <dd className="break-words">{p?.industry ?? "—"}</dd>
      <dt className="text-muted-foreground">Experience</dt>
      <dd>{formatExperience(p?.experienceMonths ?? null) ?? "—"}</dd>
      <dt className="text-muted-foreground">Current company</dt>
      <dd className="break-words">{p?.currentCompany ?? "—"}</dd>
      <dt className="text-muted-foreground">Current CTC</dt>
      <dd className="tabular">{p?.currentCtcPaise == null ? "—" : `${formatPaise(p.currentCtcPaise)} a year`}</dd>
      <CustomValueDetails fields={fields} values={p?.customFields} />
    </dl>
  );
}
