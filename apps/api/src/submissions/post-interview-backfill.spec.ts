import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  INTERVIEW_RESULT_POST_STATUS,
  INTERVIEW_RESULTS,
  completedRoundPostStatus,
} from '@fa/shared';

// T-2479, D-22479: the post-interview outcome backfill must match the app's mapping, touch only live submissions with
// no outcome that are not at a lineup stage, and stay safe to run again.
describe('post-interview outcome backfill (T-2479)', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'prisma/migrations/20270118210100_t2479_post_interview_backfill/migration.sql',
    ),
    'utf8',
  );
  const code = sql
    .split('\n')
    .filter((l) => !l.startsWith('--'))
    .join('\n');

  it('reads only completed rounds of live submissions not at Selected, Joined or Dropped', () => {
    expect(code).toContain(`WHERE i.status = 'COMPLETED'`);
    expect(code).toContain(`s."archivedAt" IS NULL`);
    expect(code).toContain(`s.stage NOT IN ('SELECTED', 'JOINED', 'DROPPED')`);
  });

  it('picks the latest completed round per submission', () => {
    expect(code).toContain('SELECT DISTINCT ON (i."submissionId")');
    expect(code).toContain(
      'ORDER BY i."submissionId", i.round DESC, i."updatedAt" DESC, i.id DESC',
    );
  });

  it('updates only a submission that has no outcome yet, so it is safe to run again', () => {
    const update = code.slice(code.indexOf('UPDATE submissions'));
    expect(update).toMatch(/AND s\."postInterviewStatus" IS NULL;\s*$/);
    expect(code.match(/"postInterviewStatus" IS NULL/g)).toHaveLength(2);
  });

  it('maps each result like INTERVIEW_RESULT_POST_STATUS', () => {
    for (const result of INTERVIEW_RESULTS) {
      const to = INTERVIEW_RESULT_POST_STATUS[result];
      const line = code
        .split('\n')
        .find(
          (l) => l.includes(`'${result}'`) && l.includes('WHEN latest.result'),
        );
      expect(line, result).toBeDefined();
      expect(line).toContain(`THEN '${to}'`);
    }
  });

  it('maps a round with no result like completedRoundPostStatus', () => {
    expect(code).toContain(
      `WHEN latest.round = 1 THEN '${completedRoundPostStatus(1)}'`,
    );
    expect(code).toContain(
      `WHEN latest.round = 2 THEN '${completedRoundPostStatus(2)}'`,
    );
    expect(code).toContain(`ELSE '${completedRoundPostStatus(3)}'`);
  });

  it('writes no change-log rows and deletes nothing', () => {
    expect(code).not.toMatch(/INSERT/i);
    expect(code).not.toMatch(/DELETE/i);
    expect(code).not.toContain('submission_post_interview_changes');
  });
});
