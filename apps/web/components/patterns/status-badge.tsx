import {
  ATTENDANCE_STATUS_LABEL,
  JOINING_STATUS_LABEL,
  type JoiningStatus,
  PRESENCE_STATUS_LABEL,
  TASK_STATUS_LABEL,
  type AttendanceStatus,
  type PresenceStatus,
  type Stage,
  type TaskStatus,
} from "@fa/shared";
import { cn } from "@/lib/utils";
import { useStageName } from "@/lib/pipeline-config";

const TONES = {
  neutral: "bg-muted text-muted-foreground",
  primary: "bg-primary-soft text-primary dark:text-primary-hover",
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
    <span className={cn("inline-flex h-5 shrink-0 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>
  );
}

/** A stage pill with the name already known (the vendor portal gets it from the API, it cannot read the agency's rules). */
export function StageLabelBadge({ stage, label }: { stage: Stage; label: string }) {
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium whitespace-nowrap">
      <span className={cn("size-1.5 rounded-full", STAGE_DOT[stage])} />
      {label}
    </span>
  );
}

/** A stage pill printing the agency's name for the stage (T-836a). */
export function StageBadge({ stage }: { stage: Stage }) {
  const stageLabel = useStageName();
  return <StageLabelBadge stage={stage} label={stageLabel(stage)} />;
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

/** Where someone is on a day (T-402): the attendance board, the calendar and the directory (T-417) share these tones. */
export const ATTENDANCE_TONE: Record<AttendanceStatus, Tone> = {
  NOT_CHECKED_IN: "neutral",
  CHECKED_IN: "success",
  CHECKED_OUT: "info",
  ON_LEAVE: "warning",
};

/** Attendance status pill, "Checked in", "On leave" (T-402, T-417). */
export function AttendanceStatusBadge({ status }: { status: AttendanceStatus }) {
  return <StatusBadge tone={ATTENDANCE_TONE[status]}>{ATTENDANCE_STATUS_LABEL[status]}</StatusBadge>;
}

const PRESENCE_TONE: Record<PresenceStatus, Tone> = {
  ONLINE: "success",
  IDLE: "warning",
  ON_BREAK: "info",
  OFFLINE: "neutral",
};

/** Live presence pill, "Online", "Idle", "On break" (T-798, F-054): the directory and the Live board share these tones. */
export function PresenceBadge({ status }: { status: PresenceStatus }) {
  return <StatusBadge tone={PRESENCE_TONE[status]}>{PRESENCE_STATUS_LABEL[status]}</StatusBadge>;
}

const JOINING_STATUS_TONE: Record<JoiningStatus, Tone> = {
  SCHEDULED: "neutral",
  JOINED: "info",
  ACTIVE: "success",
  NOT_JOINED: "warning",
  DROPPED: "danger",
};

/** Where a joining stands, "Pending", "Joined confirmed", "Active", "Not joined", "Dropped after joining" (T-2061, T-2157): the joinings list and sheet. */
export function JoiningStatusBadge({ status }: { status: JoiningStatus }) {
  return <StatusBadge tone={JOINING_STATUS_TONE[status]}>{JOINING_STATUS_LABEL[status]}</StatusBadge>;
}
