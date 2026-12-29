import { NotFoundException } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import { submissionWriteScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrescreeningService } from '../prescreening/prescreening.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  clientFormBasicsSelect,
  toClientFormBasics,
} from './client-form-basics.js';
import { NO_SUBMISSION } from './submission-messages.js';
import { SubmissionsService } from './submissions.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const SUBMISSION = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const as = (role: Role) => ({ agencyId: AGENCY, id: ME, role });

type Row = Parameters<typeof toClientFormBasics>[0];

const FULL: Row = {
  name: 'Deepa',
  phone: '9876543210',
  email: 'deepa@example.com',
  education: 'B.Com',
  dateOfBirth: new Date('2000-03-31T00:00:00Z'),
  currentLocation: 'Pune',
  experienceMonths: 0,
  currentCompany: 'Deepa Foods',
  sector: 'Banking',
  currentCtcPaise: 45_000_050,
  expectedCtcPaise: 0,
  noticePeriodDays: 0,
  owner: { id: ME, name: 'Deepa' },
  vendor: { id: 'v1', code: 1, name: 'Deepa Staffing' },
  submittedByVendorUser: { id: 's1', name: 'Deepa Seat', isMain: false },
};

const EMPTY: Row = {
  name: 'Deepa',
  phone: '9876543210',
  email: null,
  education: null,
  dateOfBirth: null,
  currentLocation: null,
  experienceMonths: null,
  currentCompany: null,
  sector: null,
  currentCtcPaise: null,
  expectedCtcPaise: null,
  noticePeriodDays: null,
  owner: { id: ME, name: 'Deepa' },
  vendor: null,
  submittedByVendorUser: null,
};

describe('toClientFormBasics (T-2564)', () => {
  it('gives a full candidate, the birth date as a day and zeros as zeros', () => {
    const { submittedByVendorUser, ...rest } = FULL;
    expect(submittedByVendorUser).toBeTruthy();
    expect(toClientFormBasics(FULL)).toEqual({
      ...rest,
      dateOfBirth: '2000-03-31',
      vendorSeat: { id: 's1', name: 'Deepa Seat' },
    });
  });

  it('keeps what is blank as null', () => {
    const { submittedByVendorUser, ...rest } = EMPTY;
    expect(submittedByVendorUser).toBeNull();
    expect(toClientFormBasics(EMPTY)).toEqual({ ...rest, vendorSeat: null });
  });
});

describe('SubmissionsService.clientFormBasics (T-2564, D-22564)', () => {
  const findFirst = vi.fn();
  const service = new SubmissionsService(
    { submission: { findFirst } } as unknown as PrismaService,
    {} as PrescreeningService,
    {} as FeeRevisionsService,
    {} as never,
  );

  beforeEach(() => {
    findFirst.mockReset().mockResolvedValue({ candidate: EMPTY });
  });

  it.each(ROLES.map((role) => [role]))(
    'looks the submission up in the %s write scope, the scope of the save',
    async (role: Role) => {
      await service.clientFormBasics(as(role), SUBMISSION);
      expect(findFirst).toHaveBeenCalledExactlyOnceWith({
        where: {
          AND: [
            { id: SUBMISSION },
            submissionWriteScope(as(role)),
            LIVE_SUBMISSION,
          ],
        },
        select: { candidate: { select: clientFormBasicsSelect(role) } },
      });
    },
  );

  it('answers with the candidate’s details', async () => {
    await expect(
      service.clientFormBasics(as('RECRUITER'), SUBMISSION),
    ).resolves.toEqual(toClientFormBasics(EMPTY));
  });

  it('is a 404 outside the scope', async () => {
    findFirst.mockResolvedValue(null);
    await expect(
      service.clientFormBasics(as('TL'), SUBMISSION),
    ).rejects.toThrow(new NotFoundException(NO_SUBMISSION));
  });

  it.each<[Role, boolean]>([
    ['BOSS', true],
    ['MANAGER', true],
    ['TL', false],
    ['RECRUITER', false],
  ])('reads the vendor’s seat for %s: %s (D-432)', (role, seen) => {
    expect(clientFormBasicsSelect(role).submittedByVendorUser !== false).toBe(
      seen,
    );
  });
});
