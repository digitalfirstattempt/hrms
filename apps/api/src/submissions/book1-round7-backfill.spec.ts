import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The statements of a migration, without its comments. */
const statements = (name: string) =>
  readFileSync(
    join(process.cwd(), 'prisma/migrations', name, 'migration.sql'),
    'utf8',
  )
    .split('\n')
    .filter((line) => !line.startsWith('--'))
    .join('\n');

// Both data fixes touch only the rows the app now writes itself, and are safe to run again.
describe('data fixes of T-2519 and T-2521', () => {
  it('counts the form of a booked candidate as filled only at a client with no live question, once', () => {
    const sql = statements('20270123010000_t2519_client_form_filled_backfill');
    expect(sql).toContain('MIN("createdAt") AS at FROM interviews');
    expect(sql).toContain('s."clientFormFilledAt" IS NULL');
    expect(sql).toContain('s."clientFieldAnswers" IS NULL');
    expect(sql).toMatch(
      /NOT EXISTS \(\s*SELECT 1 FROM client_custom_fields f WHERE f\."clientId" = r\."clientId" AND f\."archivedAt" IS NULL/,
    );
  });

  it('gives Interview done only to live rows at Interview completed whose outcome was never set', () => {
    const sql = statements(
      '20270123010100_t2521_interview_completed_outcome_backfill',
    );
    expect(sql).toContain(`SET "postInterviewStatus" = 'INTERVIEW_DONE'`);
    expect(sql).toContain(`s.stage = 'INTERVIEW_COMPLETED'`);
    expect(sql).toContain('s."archivedAt" IS NULL');
    expect(sql).toContain('s."postInterviewStatus" IS NULL');
    expect(sql).toMatch(
      /NOT EXISTS \(\s*SELECT 1 FROM submission_post_interview_changes c/,
    );
  });
});
