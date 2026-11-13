import { AUTOMATION_TEXT_MAX } from '@fa/shared';
import { parseResults, toRunResponse } from './automation-run-response.js';
import {
  actionProblem,
  conditionProblem,
  contextOf,
  parseActions,
  parseConditions,
  withContext,
} from './automation-rule.js';
import { statusOf, subjectOf } from './automation-runner.service.js';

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

  it('adds the stage, never a name, and keeps the text within its limit', () => {
    expect(contextOf({ stage: 'SELECTED' })).toBe(' (new stage: Selected)');
    expect(contextOf({ stage: 'NOPE' })).toBe('');
    expect(contextOf({})).toBe('');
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

{
  describe('Automation: pure rules', () => {
    it('reads stored conditions and actions and drops malformed entries', () => {
      expect(parseConditions(null)).toEqual([]);
      expect(parseConditions('x')).toEqual([]);
      expect(
        parseConditions([
          null,
          [],
          { field: 'stage', op: 'IN', values: ['DROPPED'] },
          { field: 'nope', op: 'IN', values: [] },
          { field: 'stage', op: 'XX', values: [] },
          { field: 'stage', op: 'IN', values: 'DROPPED' },
          { field: 'stage', op: 'IN', values: [1] },
        ]),
      ).toEqual([{ field: 'stage', op: 'IN', values: ['DROPPED'] }]);
      expect(parseActions(undefined)).toEqual([]);
      expect(
        parseActions([
          5,
          { type: 'NOTIFY', userId: 'u', text: 't' },
          { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 3 },
          { type: 'BAD', userId: 'u', text: 't' },
          { type: 'NOTIFY', userId: 1, text: 't' },
          { type: 'NOTIFY', userId: 'u', text: 1 },
        ]),
      ).toEqual([
        { type: 'NOTIFY', userId: 'u', text: 't', dueInDays: null },
        { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 3 },
      ]);
      expect(parseResults('x')).toEqual([]);
      expect(
        parseResults([
          1,
          null,
          { type: 'NOTIFY', ok: true, message: 'Sent.' },
          { type: 'NOTIFY', ok: 'yes', message: 'x' },
          { type: 'NOTIFY', ok: true, message: 1 },
          { type: 'GONE', ok: true, message: 'x' },
        ]),
      ).toEqual([{ type: 'NOTIFY', ok: true, message: 'Sent.' }]);
    });

    it('explains why conditions and actions do not suit the event', () => {
      const stage = (values: string[]) => ({
        field: 'stage' as const,
        op: 'IN' as const,
        values,
      });
      expect(
        conditionProblem('submission.stage_changed', [stage(['DROPPED'])]),
      ).toBeNull();
      expect(conditionProblem('candidate.created', [stage(['DROPPED'])])).toBe(
        'This event cannot be filtered. Remove the conditions.',
      );
      expect(
        conditionProblem('submission.stage_changed', [
          stage(['DROPPED']),
          stage(['JOINED']),
        ]),
      ).toBe('Use new stage once.');
      expect(
        conditionProblem('submission.stage_changed', [stage(['NOWHERE'])]),
      ).toBe('Choose values from the list.');
      expect(
        actionProblem([
          { type: 'NOTIFY', userId: 'u', text: 't', dueInDays: 2 },
        ]),
      ).toBe('Only a task has a due date.');
      expect(
        actionProblem([
          { type: 'NOTIFY', userId: 'u', text: 't', dueInDays: null },
          { type: 'CREATE_TASK', userId: 'u', text: 't', dueInDays: 2 },
        ]),
      ).toBeNull();
    });

    it('adds the new stage to a message and keeps it within the limit', () => {
      expect(contextOf({ stage: 'DROPPED' })).toBe(' (new stage: Dropped)');
      expect(contextOf({ stage: 'NOWHERE' })).toBe('');
      expect(contextOf({})).toBe('');
      expect(withContext('Hello', ' (x)')).toBe('Hello (x)');
      const long = withContext('a'.repeat(1000), ' (x)');
      expect(long.endsWith('…')).toBe(true);
      expect(long.length).toBeLessThan(1000);
    });

    it('gives a run the right overall status', () => {
      const ok = { type: 'NOTIFY' as const, ok: true, message: '' };
      const bad = { ...ok, ok: false };
      expect(statusOf([ok, ok])).toBe('SUCCEEDED');
      expect(statusOf([bad, bad])).toBe('FAILED');
      expect(statusOf([ok, bad])).toBe('PARTIAL');
      expect(statusOf([])).toBe('FAILED');
    });
  });
}
