import { STAGE_LABEL, TASK_STATUS_LABEL, type Stage, type TaskStatus } from "@fa/shared";
import { cn } from "@/lib/utils";

const TONES = {
  neutral: "bg-muted text-muted-foreground",
  primary: "bg-primary-soft text-primary",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
} as const;

/** Dot colour per pipeline stage (`stage-*` tokens), for `StageBadge` and the pipeline board. */
export const STAGE_DOT: Record<Stage, string> = {
  INTERESTED: "bg-stage-interested",
  CV_SUBMITTED: "bg-stage-cv-submitted",
  SCREENING: "bg-stage-screening",
  INTERVIEW_SCHEDULED: "bg-stage-interview-scheduled",
  INTERVIEW_COMPLETED: "bg-stage-interview-completed",
  SELECTED: "bg-stage-selected",
  JOINED: "bg-stage-joined",
  DROPPED: "bg-stage-dropped",
};

export type Tone = keyof typeof TONES;

export function StatusBadge({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-xs font-medium", TONES[tone])}>{children}</span>
  );
}

export function StageBadge({ stage }: { stage: Stage }) {
  return (
    <span className="inline-flex h-5 items-center gap-1.5 rounded-full border px-2 text-xs font-medium">
      <span className={cn("size-1.5 rounded-full", STAGE_DOT[stage])} />
      {STAGE_LABEL[stage]}
    </span>
  );
}

const TASK_STATUS_TONE: Record<TaskStatus, Tone> = {
  TODO: "neutral",
  IN_PROGRESS: "info",
  DONE: "success",
};

/** Task and follow-up progress pill (T-403). */
export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <StatusBadge tone={TASK_STATUS_TONE[status]}>{TASK_STATUS_LABEL[status]}</StatusBadge>;
}
