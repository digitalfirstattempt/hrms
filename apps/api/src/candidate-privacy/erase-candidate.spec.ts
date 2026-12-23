import { ERASED_CANDIDATE_NAME } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import {
  ERASE_FORMS_PAGE_SIZE,
  applicationsOfPerson,
  eraseCandidate,
  eraseMatchingApplications,
} from './erase-candidate.js';

const CANDIDATE = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-11-28T19:00:00.000Z');
const EARLIER = new Date('2026-01-05T10:00:00.000Z');

function tx(
  over: { forms?: { id: string; resumeKey?: string | null }[] } = {},
) {
  const t = {
    candidate: {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    candidateNote: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    candidateContact: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    candidateConsentEvent: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    submissionCallChange: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    jobApplication: {
      findMany: vi.fn().mockResolvedValue(over.forms ?? []),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    jobApplicationRemarkChange: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    jobApplicationCallChange: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    $executeRaw: vi.fn().mockResolvedValue(0),
  };
  return t;
}
const asTx = (t: unknown) => t as Prisma.TransactionClient;

describe('eraseCandidate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function before(over: Record<string, unknown> = {}) {
    const t = tx();
    t.candidate.findUniqueOrThrow.mockResolvedValue({
      resumeKey: 'resume-key.pdf',
      archivedAt: null,
      erasedAt: null,
      ...over,
    });
    return t;
  }

  it('blanks every identity and profile column, and returns the resume key', async () => {
    const t = before();
    const key = await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.candidate.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: CANDIDATE },
      select: { resumeKey: true, archivedAt: true, erasedAt: true },
    });
    expect(t.candidate.update).toHaveBeenCalledWith({
      where: { id: CANDIDATE },
      data: {
        name: ERASED_CANDIDATE_NAME,
        phone: `erased-${CANDIDATE}`,
        email: null,
        currentCompany: null,
        experienceMonths: null,
        currentCtcPaise: null,
        expectedCtcPaise: null,
        noticePeriodDays: null,
        currentLocation: null,
        education: null,
        skills: null,
        dateOfBirth: null,
        gender: null,
        sector: null,
        cvSharedWith: null,
        ownsTwoWheeler: null,
        notes: null,
        customFields: {},
        resumeKey: null,
        resumeFileName: null,
        resumeMimeType: null,
        resumeSizeBytes: null,
        resumeUploadedAt: null,
        vendorRemark: null,
        erasedAt: NOW,
        archivedAt: NOW,
      },
    });
    expect(key).toBe('resume-key.pdf');
  });

  it('returns null when the candidate had no resume', async () => {
    const t = before({ resumeKey: null });
    await expect(eraseCandidate(asTx(t), CANDIDATE, ME)).resolves.toBeNull();
  });

  it('keeps an earlier erasure and archive time', async () => {
    const t = before({ erasedAt: EARLIER, archivedAt: EARLIER });
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.candidate.update.mock.calls[0]?.[0].data).toMatchObject({
      erasedAt: EARLIER,
      archivedAt: EARLIER,
    });
  });

  it('stamps a candidate archived earlier but not yet erased only with the erasure time', async () => {
    const t = before({ archivedAt: EARLIER });
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.candidate.update.mock.calls[0]?.[0].data).toMatchObject({
      erasedAt: NOW,
      archivedAt: EARLIER,
    });
  });

  it('blanks the notes and stamps who archived them', async () => {
    const t = before();
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.candidateNote.updateMany).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE },
      data: { body: '[erased]', archivedAt: NOW, archivedById: ME },
    });
  });

  it('clears the free text of contacts and consent events that have any', async () => {
    const t = before();
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.candidateContact.updateMany).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE, note: { not: null } },
      data: { note: null },
    });
    expect(t.candidateConsentEvent.updateMany).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE, note: { not: null } },
      data: { note: null },
    });
  });

  it("blanks the call notes on the candidate's partner applications (T-2474)", async () => {
    const t = before();
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.submissionCallChange.updateMany).toHaveBeenCalledWith({
      where: { submission: { candidateId: CANDIDATE }, note: { not: null } },
      data: { note: null },
    });
  });

  it('skips the form updates when no job form is converted into the candidate', async () => {
    const t = before();
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.jobApplication.findMany).toHaveBeenCalledWith({
      where: { candidateId: CANDIDATE },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: ERASE_FORMS_PAGE_SIZE,
    });
    expect(t.jobApplication.updateMany).not.toHaveBeenCalled();
    expect(t.jobApplicationRemarkChange.updateMany).not.toHaveBeenCalled();
    expect(t.jobApplicationCallChange.updateMany).not.toHaveBeenCalled();
  });

  it('blanks converted forms and their remark history', async () => {
    const t = before();
    t.jobApplication.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.jobApplication.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] } },
      data: {
        name: ERASED_CANDIDATE_NAME,
        phone: `erased-${CANDIDATE}`,
        email: null,
        skills: null,
        note: null,
        experienceYears: null,
        // The optional profile the applicant typed (T-2481) is theirs too.
        location: null,
        qualification: null,
        industry: null,
        currentCompany: null,
        currentCtcPaise: null,
        customFields: Prisma.DbNull,
        remark: null,
      },
    });
    expect(t.jobApplicationRemarkChange.updateMany).toHaveBeenCalledWith({
      where: { applicationId: { in: ['a', 'b'] } },
      data: { fromRemark: null, toRemark: null },
    });
    // The call notes (T-2472) may hold what the applicant said.
    expect(t.jobApplicationCallChange.updateMany).toHaveBeenCalledWith({
      where: { applicationId: { in: ['a', 'b'] } },
      data: { note: null },
    });
  });

  it('pages converted forms by id so any number are blanked', async () => {
    const t = before();
    const full = Array.from({ length: ERASE_FORMS_PAGE_SIZE }, (_, i) => ({
      id: `f${String(i).padStart(4, '0')}`,
    }));
    t.jobApplication.findMany
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([{ id: 'g1' }]);
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.jobApplication.findMany).toHaveBeenCalledTimes(2);
    expect(t.jobApplication.findMany.mock.calls[1]?.[0]).toEqual({
      where: { candidateId: CANDIDATE, id: { gt: full[full.length - 1]?.id } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: ERASE_FORMS_PAGE_SIZE,
    });
    expect(t.jobApplication.updateMany).toHaveBeenCalledTimes(2);
    expect(t.jobApplication.updateMany.mock.calls[1]?.[0].where).toEqual({
      id: { in: ['g1'] },
    });
    expect(t.jobApplicationRemarkChange.updateMany).toHaveBeenCalledTimes(2);
    expect(t.jobApplicationCallChange.updateMany).toHaveBeenCalledTimes(2);
  });

  it('stops after a page that is exactly full and the next is empty', async () => {
    const t = before();
    const full = Array.from({ length: ERASE_FORMS_PAGE_SIZE }, (_, i) => ({
      id: `f${i}`,
    }));
    t.jobApplication.findMany
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([]);
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.jobApplication.findMany).toHaveBeenCalledTimes(2);
    expect(t.jobApplication.updateMany).toHaveBeenCalledTimes(1);
  });

  it('runs the merge-undo cleanup once with the candidate id for both sides', async () => {
    const t = before();
    await eraseCandidate(asTx(t), CANDIDATE, ME);
    expect(t.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, ...params] = t.$executeRaw.mock.calls[0] ?? [];
    expect(String(strings.join('?'))).toContain('candidate_merges');
    expect(params).toEqual([CANDIDATE, CANDIDATE]);
  });

  it('writes nothing when the candidate does not exist', async () => {
    const t = tx();
    t.candidate.findUniqueOrThrow.mockRejectedValue(new Error('missing'));
    await expect(eraseCandidate(asTx(t), CANDIDATE, ME)).rejects.toThrow(
      'missing',
    );
    expect(t.candidate.update).not.toHaveBeenCalled();
    expect(t.$executeRaw).not.toHaveBeenCalled();
  });
});

describe('eraseMatchingApplications', () => {
  function person(over: Record<string, unknown> = {}) {
    const t = tx();
    t.candidate.findUniqueOrThrow.mockResolvedValue({
      phone: '9876543210',
      email: 'deepa@example.test',
      agencyId: AGENCY,
      ...over,
    });
    return t;
  }

  it('fails before any form query when the person is missing', async () => {
    const t = tx();
    t.candidate.findUniqueOrThrow.mockRejectedValue(new Error('missing'));
    await expect(eraseMatchingApplications(asTx(t), CANDIDATE)).rejects.toThrow(
      'missing',
    );
    expect(t.jobApplication.findMany).not.toHaveBeenCalled();
  });

  it('returns no keys and updates nothing when no unconverted form matches', async () => {
    const t = person();
    await expect(
      eraseMatchingApplications(asTx(t), CANDIDATE),
    ).resolves.toEqual([]);
    expect(t.jobApplication.updateMany).not.toHaveBeenCalled();
    expect(t.jobApplicationRemarkChange.updateMany).not.toHaveBeenCalled();
    expect(t.jobApplicationCallChange.updateMany).not.toHaveBeenCalled();
  });

  it('matches unconverted forms by phone or email inside the person’s agency', async () => {
    const t = person();
    await eraseMatchingApplications(asTx(t), CANDIDATE);
    expect(t.candidate.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: CANDIDATE },
      select: { phone: true, email: true, agencyId: true },
    });
    expect(t.jobApplication.findMany).toHaveBeenCalledWith({
      where: {
        requirement: { client: { agencyId: AGENCY } },
        candidateId: null,
        OR: [
          { phone: '9876543210' },
          { email: { equals: 'deepa@example.test', mode: 'insensitive' } },
        ],
      },
      select: { id: true, resumeKey: true },
      orderBy: { id: 'asc' },
      take: ERASE_FORMS_PAGE_SIZE,
    });
  });

  it.each([null, ''])(
    'matches by phone only when the email is %j',
    async (email) => {
      const t = person({ email });
      await eraseMatchingApplications(asTx(t), CANDIDATE);
      expect(t.jobApplication.findMany.mock.calls[0]?.[0].where.OR).toEqual([
        { phone: '9876543210' },
      ]);
    },
  );

  it('blanks the matches and their resume fields, and returns the stored keys', async () => {
    const t = person();
    t.jobApplication.findMany.mockResolvedValue([
      { id: 'a', resumeKey: 'r1.pdf' },
      { id: 'b', resumeKey: null },
    ]);
    const keys = await eraseMatchingApplications(asTx(t), CANDIDATE);
    expect(t.jobApplication.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] } },
      data: {
        name: ERASED_CANDIDATE_NAME,
        phone: `erased-${CANDIDATE}`,
        email: null,
        skills: null,
        note: null,
        experienceYears: null,
        // The optional profile the applicant typed (T-2481) is theirs too.
        location: null,
        qualification: null,
        industry: null,
        currentCompany: null,
        currentCtcPaise: null,
        customFields: Prisma.DbNull,
        remark: null,
        resumeKey: null,
        resumeFileName: null,
        resumeMimeType: null,
        resumeSizeBytes: null,
      },
    });
    expect(t.jobApplicationRemarkChange.updateMany).toHaveBeenCalledWith({
      where: { applicationId: { in: ['a', 'b'] } },
      data: { fromRemark: null, toRemark: null },
    });
    // The call notes (T-2472) may hold what the applicant said.
    expect(t.jobApplicationCallChange.updateMany).toHaveBeenCalledWith({
      where: { applicationId: { in: ['a', 'b'] } },
      data: { note: null },
    });
    expect(keys).toEqual(['r1.pdf']);
  });

  it('pages the matches by id and collects the keys of every page', async () => {
    const t = person();
    const full = Array.from({ length: ERASE_FORMS_PAGE_SIZE }, (_, i) => ({
      id: `f${String(i).padStart(4, '0')}`,
      resumeKey: i === 0 ? 'first.pdf' : null,
    }));
    t.jobApplication.findMany
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([{ id: 'g1', resumeKey: 'last.pdf' }]);
    const keys = await eraseMatchingApplications(asTx(t), CANDIDATE);
    expect(t.jobApplication.findMany).toHaveBeenCalledTimes(2);
    expect(t.jobApplication.findMany.mock.calls[1]?.[0]).toMatchObject({
      where: { id: { gt: full[full.length - 1]?.id }, candidateId: null },
      orderBy: { id: 'asc' },
      take: ERASE_FORMS_PAGE_SIZE,
    });
    expect(t.jobApplication.updateMany).toHaveBeenCalledTimes(2);
    expect(
      t.jobApplication.updateMany.mock.calls[0]?.[0].where.id.in,
    ).toHaveLength(ERASE_FORMS_PAGE_SIZE);
    expect(keys).toEqual(['first.pdf', 'last.pdf']);
  });
});

describe('applicationsOfPerson', () => {
  const base = {
    id: CANDIDATE,
    phone: '9876543210',
    email: 'deepa@example.test' as string | null,
    agencyId: AGENCY,
  };

  it('covers converted forms and unconverted matches, inside the agency', () => {
    expect(applicationsOfPerson(base)).toEqual({
      requirement: { client: { agencyId: AGENCY } },
      OR: [
        { candidateId: CANDIDATE },
        {
          candidateId: null,
          OR: [
            { phone: '9876543210' },
            { email: { equals: 'deepa@example.test', mode: 'insensitive' } },
          ],
        },
      ],
    });
  });

  it('matches the unconverted forms by phone only without an email', () => {
    const where = applicationsOfPerson({ ...base, email: null });
    expect(where.OR?.[1]).toEqual({
      candidateId: null,
      OR: [{ phone: '9876543210' }],
    });
  });

  it('never matches a form converted to someone else by its phone', () => {
    const where = applicationsOfPerson(base);
    expect(where.OR?.[1]).toMatchObject({ candidateId: null });
  });
});
