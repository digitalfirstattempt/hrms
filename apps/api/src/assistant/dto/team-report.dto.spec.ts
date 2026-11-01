import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { TeamReportDto } from './team-report.dto.js';

async function problems(body: unknown): Promise<string[]> {
  const errors = await validate(plainToInstance(TeamReportDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('TeamReportDto', () => {
  it('accepts this week and this month', async () => {
    expect(await problems({ period: 'WEEK' })).toEqual([]);
    expect(await problems({ period: 'MONTH' })).toEqual([]);
  });

  it('refuses a missing, unknown or differently written period', async () => {
    for (const body of [
      {},
      { period: 'YEAR' },
      { period: 'week' },
      { period: null },
    ]) {
      expect(await problems(body)).toEqual(['Choose this week or this month.']);
    }
  });

  it('refuses anything else in the body: who it covers is never an input', async () => {
    expect(await problems({ period: 'WEEK', userId: 'u1' })).toEqual([
      'property userId should not exist',
    ]);
  });
});
