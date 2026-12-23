import type { PrismaService } from '../prisma/prisma.service.js';
import { partnerCandidateDetails } from './partner-candidate-details.js';

const AGENCY = 'a-1';

function setup(customFields: unknown, hidden: string[] = []) {
  const submission = {
    findMany: vi.fn().mockResolvedValue([
      {
        id: 's-1',
        candidate: {
          phone: '9876543210',
          currentLocation: null,
          education: null,
          sector: null,
          experienceMonths: null,
          currentCompany: null,
          currentCtcPaise: null,
          customFields,
        },
      },
    ]),
  };
  const customField = {
    findMany: vi.fn().mockResolvedValue(hidden.map((id) => ({ id }))),
  };
  return {
    submission,
    customField,
    db: { submission, customField } as unknown as PrismaService,
  };
}

describe('partnerCandidateDetails custom values (T-2511)', () => {
  it('returns the candidate values, without the fields hidden from the role', async () => {
    const { db, customField } = setup({ product: 'Home loans', pay: 'x' }, [
      'pay',
    ]);
    const details = await partnerCandidateDetails(
      db,
      { agencyId: AGENCY, role: 'RECRUITER' },
      [{ id: 's-1' }],
    );
    expect(details.get('s-1')?.customFields).toEqual({ product: 'Home loans' });
    expect(customField.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        entity: 'CANDIDATE',
        hiddenFromRoles: { has: 'RECRUITER' },
      },
      select: { id: true },
    });
  });

  it('the Owner sees every value, and no value reads no hidden list', async () => {
    const owner = setup({ pay: 'x' }, ['pay']);
    const seen = await partnerCandidateDetails(
      owner.db,
      { agencyId: AGENCY, role: 'BOSS' },
      [{ id: 's-1' }],
    );
    expect(seen.get('s-1')?.customFields).toEqual({ pay: 'x' });
    const none = setup({});
    const details = await partnerCandidateDetails(
      none.db,
      { agencyId: AGENCY, role: 'TL' },
      [{ id: 's-1' }],
    );
    expect(details.get('s-1')?.customFields).toEqual({});
    expect(none.customField.findMany).not.toHaveBeenCalled();
  });

  it('an empty page reads nothing', async () => {
    const { db, submission } = setup({});
    await expect(
      partnerCandidateDetails(db, { agencyId: AGENCY, role: 'BOSS' }, []),
    ).resolves.toEqual(new Map());
    expect(submission.findMany).not.toHaveBeenCalled();
  });
});
