import { AUTOMATION_TEXT_MAX, STAGE_LABEL, type Stage } from '@fa/shared';
import { parseResults, toRunResponse } from './automation-run-response.js';
import {
  actionProblem,
  conditionProblem,
  contextOf,
  parseActions,
  parseConditions,
  parseSnapshot,
  ruleSnapshot,
  withContext,
} from './automation-rule.js';
import { statusOf, subjectOf } from './automation-runner.service.js';

const defaultName = (stage: Stage) => STAGE_LABEL[stage];

describe('rule snapshots (T-2154, NEW-013, D-22154c)', () => {
  const row = {
    name: 'Tell Deepa',
    event: 'candidate.created',
    conditions: [{ field: 'stage', op: 'IN', values: ['DROPPED'] }],
    actions: [
      { type: 'NOTIFY', userId: 'u1', text: 'New candidate', dueInDays: null },
    ],
    active: false,
    archivedAt: new Date('2026-11-20T10:00:00Z'),
  };

  it('keeps every field a step can change, and reads it back the same', () => {
    const snapshot = ruleSnapshot(row);
    expect(snapshot).toEqual({
      name: 'Tell Deepa',
      event: 'candidate.created',
      conditions: parseConditions(row.conditions),
      actions: parseActions(row.actions),
      active: false,
      archived: true,
    });
    expect(parseSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(
      snapshot,
    );
  });

  it('reads no snapshot from an old row or a malformed one', () => {
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot({ name: 'x' })).toBeNull();
    expect(
      parseSnapshot({
        name: 'x',
        event: 'nope',
        conditions: [],
        actions: [],
        active: true,
        archived: false,
      }),
    ).toBeNull();
    expect(ruleSnapshot({ ...row, event: 'nope' })).toBeNull();
  });
});

describe('automation rules', () => {
  it('reads stored conditions and drops a malformed one', () => {
    expect(
      parseConditions([
        { field: 'stage', op: 'IN', values: ['DROPPED'] },
        { field: 'nope', op: 'IN', values: [] },
        { field: 'stage', op: 'IN', values: [1] },
        'x',
      ]),
    ).toEqual([{ field: 'stage', op: 'IN', values: ['DROPPED'] }]);
    expect(parseConditions(null)).toEqual([]);
  });

  it('reads stored actions and drops a malformed one', () => {
    expect(
      parseActions([
        { type: 'NOTIFY', userId: 'u', text: 't' },
        { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 3 },
        { type: 'NOPE', userId: 'u', text: 't' },
        { type: 'NOTIFY', userId: 1, text: 't' },
        7,
      ]),
    ).toEqual([
      { type: 'NOTIFY', userId: 'u', text: 't', dueInDays: null },
      { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 3 },
    ]);
    expect(parseActions({})).toEqual([]);
  });

  it('checks conditions against the event', () => {
    const stage = (values: string[]) => ({
      field: 'stage' as const,
      op: 'IN' as const,
      values,
    });
    expect(
      conditionProblem('submission.stage_changed', [stage(['DROPPED'])]),
    ).toBeNull();
    expect(conditionProblem('submission.stage_changed', [stage(['X'])])).toBe(
      'Choose values from the list.',
    );
    expect(
      conditionProblem('submission.stage_changed', [
        stage(['DROPPED']),
        stage(['JOINED']),
      ]),
    ).toBe('Use new stage once.');
    expect(conditionProblem('candidate.created', [stage(['DROPPED'])])).toBe(
      'This event cannot be filtered. Remove the conditions.',
    );
  });

  it('allows a due date on a task only', () => {
    const base = { userId: 'u', text: 't' };
    expect(
      actionProblem([{ ...base, type: 'CREATE_TASK', dueInDays: 2 }]),
    ).toBeNull();
    expect(actionProblem([{ ...base, type: 'NOTIFY', dueInDays: 2 }])).toBe(
      'Only a task has a due date.',
    );
  });

  it('names the stage as the agency renamed it (T-2508)', () => {
    expect(contextOf({ stage: 'SELECTED' }, () => 'Offer stage')).toBe(
      ' (new stage: Offer stage)',
    );
  });

  it('adds the stage, never a name, and keeps the text within its limit', () => {
    expect(contextOf({ stage: 'SELECTED' }, defaultName)).toBe(
      ' (new stage: Selected)',
    );
    expect(contextOf({ stage: 'NOPE' }, defaultName)).toBe('');
    expect(contextOf({}, defaultName)).toBe('');
    expect(withContext('Hi', ' (x)')).toBe('Hi (x)');
    const long = withContext('a'.repeat(AUTOMATION_TEXT_MAX), ' (x)');
    expect(long).toHaveLength(AUTOMATION_TEXT_MAX);
    expect(long.endsWith('…')).toBe(true);
  });

  it('reads the subject of an event', () => {
    expect(subjectOf('candidate.created', { candidateId: 'c' })).toEqual({
      id: 'c',
      facts: {},
    });
    expect(subjectOf('candidate.created', {})).toBeNull();
    expect(
      subjectOf('submission.stage_changed', {
        submissionId: 's',
        stage: 'JOINED',
      }),
    ).toEqual({ id: 's', facts: { stage: 'JOINED' } });
    expect(
      subjectOf('submission.stage_changed', { submissionId: 's' }),
    ).toBeNull();
  });

  it('ends a run by how many actions worked', () => {
    const ok = { type: 'NOTIFY' as const, ok: true, message: '' };
    const no = { ...ok, ok: false };
    expect(statusOf([ok, ok])).toBe('SUCCEEDED');
    expect(statusOf([ok, no])).toBe('PARTIAL');
    expect(statusOf([no])).toBe('FAILED');
    expect(statusOf([])).toBe('FAILED');
  });

  it('reads stored results', () => {
    expect(
      parseResults([
        { type: 'NOTIFY', ok: true, message: 'x' },
        { type: 'NOTIFY', ok: 'yes', message: 'x' },
        null,
      ]),
    ).toEqual([{ type: 'NOTIFY', ok: true, message: 'x' }]);
    expect(parseResults('x')).toEqual([]);
    const row = {
      id: 'r',
      ruleId: 'q',
      event: 'old.event',
      subjectId: 's',
      status: 'FAILED' as const,
      results: [],
      createdAt: new Date('2026-11-05T00:00:00Z'),
      rule: { name: 'N' },
    };
    expect(toRunResponse(row).event).toBe('candidate.created');
    expect(
      toRunResponse({ ...row, event: 'submission.stage_changed' }).event,
    ).toBe('submission.stage_changed');
  });
});
