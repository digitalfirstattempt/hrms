import { cn } from "@/lib/utils";

const TONES = {
  neutral: "bg-muted text-muted-foreground",
  primary: "bg-primary-soft text-primary",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
} as const;

export const STAGES = {
  sourced: { label: "Sourced", dot: "bg-stage-sourced" },
  screened: { label: "Screened", dot: "bg-stage-screened" },
  submitted: { label: "Submitted", dot: "bg-stage-submitted" },
  interview: { label: "Interview", dot: "bg-stage-interview" },
  offered: { label: "Offered", dot: "bg-stage-offered" },
  joined: { label: "Joined", dot: "bg-stage-joined" },
  dropped: { label: "Dropped", dot: "bg-stage-dropped" },
} as const;

export type Tone = keyof typeof TONES;
export type Stage = keyof typeof STAGES;

export function StatusBadge({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-xs font-medium", TONES[tone])}>{children}</span>
  );
}

export function StageBadge({ stage }: { stage: Stage }) {
  const s = STAGES[stage];
  return (
    <span className="inline-flex h-5 items-center gap-1.5 rounded-full border px-2 text-xs font-medium">
      <span className={cn("size-1.5 rounded-full", s.dot)} />
      {s.label}
    </span>
  );
}
