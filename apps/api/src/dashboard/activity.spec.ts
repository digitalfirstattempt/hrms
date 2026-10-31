import { ACTIVITY_FEED_SIZE } from '@fa/shared';
import { describe, expect, it } from 'vitest';
import { newestEvents, toEvent } from './activity.js';
import type { ActivityEvent } from './dto/activity.response.js';

const event = (id: string, at: string): ActivityEvent => ({
  id,
  kind: 'CANDIDATE_ADDED',
  at,
  actorName: 'Deepa',
  candidateId: id,
  candidateName: 'Deepa',
  requirementTitle: null,
  fromStage: null,
  toStage: null,
});

describe('toEvent', () => {
  it('keys the event by kind and row id and leaves the stages null when the kind has none', () => {
    const e = toEvent('INTERVIEW_SCHEDULED', {
      id: 'row-1',
      createdAt: new Date('2026-10-31T05:30:00.000Z'),
      actor: { name: 'Deepa' },
      candidate: { id: 'c-1', name: 'Deepa' },
      requirementTitle: 'Accountant',
    });
    expect(e).toEqual({
      id: 'INTERVIEW_SCHEDULED:row-1',
      kind: 'INTERVIEW_SCHEDULED',
      at: '2026-10-31T05:30:00.000Z',
      actorName: 'Deepa',
      candidateId: 'c-1',
      candidateName: 'Deepa',
      requirementTitle: 'Accountant',
      fromStage: null,
      toStage: null,
    });
  });

  it('carries both stages of a move', () => {
    const e = toEvent('STAGE_MOVED', {
      id: 'row-2',
      createdAt: new Date(),
      actor: { name: 'Deepa' },
      candidate: { id: 'c-1', name: 'Deepa' },
      requirementTitle: 'Accountant',
      fromStage: 'SCREENING',
      toStage: 'SELECTED',
    });
    expect([e.fromStage, e.toStage]).toEqual(['SCREENING', 'SELECTED']);
  });
});

describe('newestEvents', () => {
  it('merges the sources newest first', () => {
    const merged = newestEvents(
      [
        [
          event('a', '2026-10-31T10:00:00.000Z'),
          event('b', '2026-10-31T08:00:00.000Z'),
        ],
        [event('c', '2026-10-31T09:00:00.000Z')],
      ],
      10,
    );
    expect(merged.map((e) => e.id)).toEqual(['a', 'c', 'b']);
  });

  it('breaks a tie by id, the same way every time', () => {
    const at = '2026-10-31T10:00:00.000Z';
    const one = newestEvents([[event('a', at)], [event('b', at)]], 10);
    const other = newestEvents([[event('b', at)], [event('a', at)]], 10);
    expect(one.map((e) => e.id)).toEqual(['b', 'a']);
    expect(other).toEqual(one);
  });

  it('cuts to the feed size and an empty feed is empty', () => {
    const many = Array.from({ length: ACTIVITY_FEED_SIZE + 5 }, (_, i) =>
      event(
        `e${String(i).padStart(2, '0')}`,
        new Date(2026, 9, 1, 0, i).toISOString(),
      ),
    );
    const out = newestEvents([many], ACTIVITY_FEED_SIZE);
    expect(out).toHaveLength(ACTIVITY_FEED_SIZE);
    expect(out[0].id).toBe(`e${ACTIVITY_FEED_SIZE + 4}`);
    expect(newestEvents([[], []], ACTIVITY_FEED_SIZE)).toEqual([]);
  });
});
