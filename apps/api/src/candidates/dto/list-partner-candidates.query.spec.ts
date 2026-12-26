import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListPartnerCandidatesQuery } from './list-partner-candidates.query.js';

const errors = async (query: object) =>
  (await validate(plainToInstance(ListPartnerCandidatesQuery, query))).map(
    (e) => e.property,
  );

describe('ListPartnerCandidatesQuery (T-2543)', () => {
  it('takes no filter, each call status and none', async () => {
    expect(await errors({})).toEqual([]);
    for (const callStatus of [
      'NOT_CONNECTED',
      'CONTACTED',
      'INTERESTED',
      'NOT_INTERESTED',
      'none',
    ]) {
      expect(await errors({ callStatus })).toEqual([]);
    }
  });

  it('refuses any other status and a page out of range', async () => {
    expect(await errors({ callStatus: 'DO_NOT_CONTACT' })).toEqual([
      'callStatus',
    ]);
    expect(await errors({ page: '0', pageSize: '1000' })).toEqual([
      'page',
      'pageSize',
    ]);
  });
});
