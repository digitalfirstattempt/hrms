import {
  CUSTOM_STAGE_BASE,
  STAGES,
  boardColumns,
  stageName,
  statusesForStage,
  type BoardColumn,
  type CustomStage,
  type PipelineStageRule,
  type Stage,
} from "@fa/shared";

type Rules = readonly Pick<PipelineStageRule, "stage" | "label" | "enabled" | "allowedFrom">[] | undefined;
type Place = { stage: Stage; customStage: { id: string; label: string } | null };

/** A board column; `off` = the base column of a stage the agency switched off (no moves in, shown only while it holds candidates). */
export type BoardSlot = BoardColumn & { off?: boolean };

/**
 * The board's columns (T-2456a, D-22456): `boardColumns` (fixed order, then each stage's custom stages). A switched-off
 * stage keeps its base column marked `off` (T-2456c), so candidates already sitting there stay on the board; the column
 * hides itself while it is empty. The status filter (T-1904) keeps the columns of that status's stage.
 */
export function visibleColumns(rules: Rules, customStages: readonly CustomStage[] | undefined, onlyStage?: Stage): BoardSlot[] {
  const isOff = (stage: Stage) => rules?.find((r) => r.stage === stage)?.enabled === false;
  const all: BoardSlot[] = boardColumns(
    rules?.map((r) => ({ ...r, enabled: true })),
    customStages,
  ).map((c) => (c.customStageId === null && isOff(c.stage) ? { ...c, off: true } : c));
  return onlyStage ? all.filter((c) => c.stage === onlyStage) : all;
}

/** The `customStageId` list filter of a column: its id, or `none` for the stage's base column. */
export function columnFilter(column: Pick<BoardColumn, "customStageId">): string {
  return column.customStageId ?? CUSTOM_STAGE_BASE;
}

/** Whether a submission already sits in this column (same stage and same custom stage, base = null). */
export function inColumn(place: Place, stage: Stage, customStageId: string | null): boolean {
  return place.stage === stage && (place.customStage?.id ?? null) === customStageId;
}

/** Where a submission is, for the card, the sheet and the history: "Interview scheduled · Client round 2". */
export function placeName(stageLabel: string, customStage: { label: string } | null | undefined): string {
  return customStage ? `${stageLabel} · ${customStage.label}` : stageLabel;
}

/** One choice of the move dialog: a stage's base column (`customStageId` null) or one of its custom stages. */
export type MoveTarget = { key: string; stage: Stage; customStageId: string | null; label: string };

export function targetKey(stage: Stage, customStageId: string | null): string {
  return customStageId ? `${stage}:${customStageId}` : stage;
}

/**
 * What the move dialog offers (T-2456a): each stage the agency's rules let this candidate enter (switched on, and from
 * its stage when the rule names sources; D-662), its base column then its custom stages. The candidate's own stage is
 * always open for a column change (no rules, D-22456); its own column only when the stage has statuses to change.
 * `asks(stage)` true = the move is a request (T-800, T-2363), which carries no custom stage, so only the base column.
 */
export function moveTargets(
  place: Place,
  rules: Rules,
  customStages: readonly CustomStage[] | undefined,
  asks: (stage: Stage) => boolean,
): MoveTarget[] {
  const live = (customStages ?? []).filter((c) => !c.archivedAt).sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
  return STAGES.flatMap((stage) => {
    const own = stage === place.stage;
    if (!own) {
      const r = rules?.find((x) => x.stage === stage);
      if (r && (!r.enabled || (r.allowedFrom.length > 0 && !r.allowedFrom.includes(place.stage)))) return [];
    }
    const name = stageName(rules, stage);
    const columns: MoveTarget[] = [
      { key: targetKey(stage, null), stage, customStageId: null, label: name },
      ...(asks(stage) ? [] : live.filter((c) => c.kind === stage).map((c) => ({ key: targetKey(stage, c.id), stage, customStageId: c.id, label: placeName(name, c) }))),
    ];
    return own ? columns.filter((t) => !inColumn(place, t.stage, t.customStageId) || statusesForStage(stage).length > 0) : columns;
  });
}
