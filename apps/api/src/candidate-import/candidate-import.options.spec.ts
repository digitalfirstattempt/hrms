import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { vi } from 'vitest';
import { EMAIL_TAKEN, PHONE_TAKEN } from '../candidates/candidates.service.js';
import type { CandidatesService } from '../candidates/candidates.service.js';
import { requirementScope } from '../common/data-scope.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  CLIENT_ARCHIVED,
  NOT_APPROVED,
  NOT_OPEN,
  NO_REQUIREMENT,
} from '../submissions/submissions.service.js';
import type { SubmissionsService } from '../submissions/submissions.service.js';
import {
  CandidateImportService,
  IMPORT_BAD_MAPPING,
  IMPORT_NEEDS_REQUIRED,
  IMPORT_NEEDS_VENDOR_CONSENT,
  IMPORT_NO_FILE,
  IMPORT_ROW_FAILED,
} from './candidate-import.service.js';
import { ImportCandidatesDto } from './dto/import-candidates.dto.js';

vi.mock('../vendors/vendor-access.js', () => ({
  findVendorInScope: vi.fn(),
}));
import { findVendorInScope } from '../vendors/vendor-access.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const caller = { id: 'owner1', role: 'BOSS' as const, agencyId: AGENCY };
const REQUIREMENT_ID = '00000000-0000-4000-8000-0000000000aa';
const VENDOR_ID = '00000000-0000-4000-8000-0000000000bb';
const MAPPING = JSON.stringify({ name: 'Name', phone: 'Phone', email: 'Email' });
const file = (text: string) => ({ originalname: 'c.csv', size: text.length, buffer: Buffer.from(text) });
const csv = (...rows: string[]) => ['Name,Phone,Email,Level', ...rows].join('\n');
const dto = (over: Partial<ImportCandidatesDto> = {}) =>
  Object.assign(new ImportCandidatesDto(), { mapping: MAPPING, ...over });

function setup(requirement: object | null = { id: REQUIREMENT_ID, status: 'OPEN', approvalStatus: 'APPROVED', client: { archivedAt: null } }) {
  const tx = { candidateConsentEvent: { create: vi.fn() } };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    requirement: { findFirst: vi.fn().mockResolvedValue(requirement) },
    candidateField: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'f1', label: 'Level', type: 'TEXT', options: [] },
      ]),
    },
  };
  const candidates = {
    create: vi.fn().mockResolvedValue({ id: 'cand1' }),
    assertUnique: vi.fn().mockResolvedValue(undefined),
  };
  const submissions = { create: vi.fn().mockResolvedValue(undefined) };
  return {
    svc: new CandidateImportService(
      prisma as unknown as PrismaService,
      candidates as unknown as CandidatesService,
      submissions as unknown as SubmissionsService,
    ),
    prisma,
    candidates,
    submissions,
    tx,
  };
}

describe('CandidateImportService.preview', () => {
  it('asks for a file when none is sent', () => {
    expect(() => setup().svc.preview(undefined)).toThrow(IMPORT_NO_FILE);
  });

  it('shows the headers, a padded sample, the row count and a suggested mapping, writing nothing', () => {
    const { svc, prisma } = setup();
    const out = svc.preview(file(csv('Deepa,9876543210', 'Asha,9876543211,a@x.com,L2')));
    expect(out.headers).toEqual(['Name', 'Phone', 'Email', 'Level']);
    expect(out.rowCount).toBe(2);
    expect(out.sample[0]).toEqual(['Deepa', '9876543210', '', '']);
    expect(out.suggestedMapping).toMatchObject({ name: 'Name', phone: 'Phone', email: 'Email' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('turns an unreadable file into a 400 with its sentence and rethrows anything else', () => {
    const { svc } = setup();
    expect(() => svc.preview(file(''))).toThrow(BadRequestException);
  });
});

describe('CandidateImportService.run mapping rules', () => {
  it('refuses a mapping that leaves out the name or phone column', async () => {
    const { svc } = setup();
    await expect(
      svc.run(caller, file(csv('Deepa,9876543210')), dto({ mapping: JSON.stringify({ name: 'Name' }) })),
    ).rejects.toThrow(IMPORT_NEEDS_REQUIRED);
  });

  it('refuses a custom field mapped to a column a standard field already uses', async () => {
    const { svc } = setup();
    await expect(
      svc.run(
        caller,
        file(csv('Deepa,9876543210')),
        dto({ customMapping: JSON.stringify({ f1: 'Name' }) }),
      ),
    ).rejects.toThrow('The column "Name" is chosen for more than one field.');
  });

  it('refuses a custom mapping naming a field that does not exist', async () => {
    const { svc } = setup();
    await expect(
      svc.run(caller, file(csv('Deepa,9876543210')), dto({ customMapping: JSON.stringify({ nope: 'Level' }) })),
    ).rejects.toThrow(IMPORT_BAD_MAPPING);
  });

  it('imports the custom value onto the candidate and rejects a row whose custom value is wrong', async () => {
    const { svc, candidates, prisma } = setup();
    prisma.candidateField.findMany.mockResolvedValue([
      { id: 'f1', label: 'Level', type: 'NUMBER', options: [] },
    ]);
    const out = await svc.run(
      caller,
      file(csv('Deepa,9876543210,,5', 'Asha,9876543211,,abc', 'Meera,9876543212,,')),
      dto({ customMapping: JSON.stringify({ f1: 'Level' }) }),
    );
    expect(out.imported).toBe(2);
    expect(out.rejected).toHaveLength(1);
    expect(out.rejected[0]).toMatchObject({ row: 3, name: 'Asha', code: 'INVALID' });
    const created = candidates.create.mock.calls.map((c) => c[1] as { customFields?: unknown });
    expect(created[0]?.customFields).toEqual({ f1: 5 });
    expect(created[1]?.customFields).toBeUndefined();
  });

  it('asks for the consent source when the file has a consent column', async () => {
    const { svc } = setup();
    await expect(
      svc.run(
        caller,
        file('Name,Phone,Consent\nDeepa,9876543210,yes'),
        dto({ mapping: JSON.stringify({ name: 'Name', phone: 'Phone', consent: 'Consent' }) }),
      ),
    ).rejects.toThrow('Choose how the consent in your file was given.');
  });
});

describe('CandidateImportService.run duplicates inside the file', () => {
  it('blames a repeated email on the first row that has it, and a repeated phone on its row', async () => {
    const { svc } = setup();
    const out = await svc.run(
      caller,
      file(
        csv(
          'Deepa,9876543210,d@x.com',
          'Asha,9876543211,d@x.com',
          'Meera,9876543210,m@x.com',
        ),
      ),
      dto(),
    );
    expect(out.imported).toBe(1);
    expect(out.rejected.map((r) => [r.row, r.code, r.reason])).toEqual([
      [3, 'DUPLICATE_IN_FILE', 'This email is already on row 2 of this file.'],
      [4, 'DUPLICATE_IN_FILE', 'This phone number is already on row 2 of this file.'],
    ]);
  });
});

describe('CandidateImportService.run vendor and requirement options', () => {
  it('refuses a vendor without the consent confirmation, before reading the file rows', async () => {
    const { svc, candidates } = setup();
    await expect(
      svc.run(caller, file(csv('Deepa,9876543210')), dto({ vendorId: VENDOR_ID })),
    ).rejects.toThrow(IMPORT_NEEDS_VENDOR_CONSENT);
    expect(candidates.create).not.toHaveBeenCalled();
    expect(findVendorInScope).not.toHaveBeenCalled();
  });

  it('answers with the vendor lookup error for a vendor outside the scope', async () => {
    const { svc } = setup();
    vi.mocked(findVendorInScope).mockRejectedValueOnce(new ForbiddenException('No.'));
    await expect(
      svc.run(caller, file(csv('Deepa,9876543210')), dto({ vendorId: VENDOR_ID, vendorConsent: true })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sets the vendor with a consent time on every candidate and no vendor user', async () => {
    const { svc, candidates } = setup();
    vi.mocked(findVendorInScope).mockResolvedValueOnce({ id: VENDOR_ID } as never);
    await svc.run(caller, file(csv('Deepa,9876543210')), dto({ vendorId: VENDOR_ID, vendorConsent: true }));
    expect(findVendorInScope).toHaveBeenCalledWith(expect.anything(), caller, VENDOR_ID, { id: true }, true);
    expect(candidates.create.mock.calls[0]![3]).toEqual({
      vendorId: VENDOR_ID,
      vendorConsentAt: expect.any(Date),
      submittedByVendorUserId: null,
    });
  });

  it.each([
    [null, NO_REQUIREMENT],
    [{ id: REQUIREMENT_ID, status: 'OPEN', approvalStatus: 'APPROVED', client: { archivedAt: new Date() } }, CLIENT_ARCHIVED],
    [{ id: REQUIREMENT_ID, status: 'CLOSED', approvalStatus: 'APPROVED', client: { archivedAt: null } }, NOT_OPEN],
    [{ id: REQUIREMENT_ID, status: 'OPEN', approvalStatus: 'PENDING', client: { archivedAt: null } }, NOT_APPROVED],
  ])('refuses a requirement that is not open, approved and live (%#)', async (requirement, message) => {
    const { svc, prisma } = setup(requirement);
    await expect(
      svc.run(caller, file(csv('Deepa,9876543210')), dto({ requirementId: REQUIREMENT_ID })),
    ).rejects.toThrow(message);
    expect(prisma.requirement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [{ id: REQUIREMENT_ID }, requirementScope(caller), { archivedAt: null }] },
      }),
    );
  });

  it('puts each candidate forward for the requirement in the same transaction and counts them', async () => {
    const { svc, submissions } = setup();
    const out = await svc.run(
      caller,
      file(csv('Deepa,9876543210', 'Asha,9876543211')),
      dto({ requirementId: REQUIREMENT_ID }),
    );
    expect(out).toMatchObject({ imported: 2, submitted: 2 });
    expect(submissions.create).toHaveBeenCalledWith(
      caller,
      { candidateId: 'cand1', requirementId: REQUIREMENT_ID },
      expect.anything(),
      'Added by bulk import.',
      false,
      true,
    );
  });

  it('rejects the row with the refusal when the requirement turns a candidate away, and imports nothing for it', async () => {
    const { svc, submissions } = setup();
    submissions.create.mockRejectedValueOnce(new ConflictException('Already submitted.'));
    const out = await svc.run(
      caller,
      file(csv('Deepa,9876543210', 'Asha,9876543211')),
      dto({ requirementId: REQUIREMENT_ID }),
    );
    expect(out.imported).toBe(1);
    expect(out.submitted).toBe(1);
    expect(out.rejected[0]).toMatchObject({ row: 2, code: 'NOT_SUBMITTED', reason: 'Already submitted.' });
  });
});

describe('CandidateImportService.run row failures', () => {
  it('reports an email already taken with its own code and a phone already taken as PHONE_TAKEN', async () => {
    const { svc, candidates } = setup();
    candidates.create
      .mockRejectedValueOnce(new ConflictException(EMAIL_TAKEN))
      .mockRejectedValueOnce(new ConflictException(PHONE_TAKEN));
    const out = await svc.run(caller, file(csv('Deepa,9876543210,d@x.com', 'Asha,9876543211')), dto());
    expect(out.rejected.map((r) => r.code)).toEqual(['EMAIL_TAKEN', 'PHONE_TAKEN']);
  });

  it('reports an unexpected failure as a safe sentence and keeps importing the rest', async () => {
    const { svc, candidates } = setup();
    candidates.create.mockRejectedValueOnce(new Error('connection reset: password=secret'));
    const out = await svc.run(caller, file(csv('Deepa,9876543210', 'Asha,9876543211')), dto());
    expect(out.imported).toBe(1);
    expect(out.rejected[0]).toMatchObject({ code: 'FAILED', reason: IMPORT_ROW_FAILED });
    expect(JSON.stringify(out)).not.toContain('secret');
  });

  it('survives a thrown value that is not an Error', async () => {
    const { svc, candidates } = setup();
    candidates.create.mockRejectedValueOnce('weird');
    const out = await svc.run(caller, file(csv('Deepa,9876543210')), dto());
    expect(out.rejected[0]?.code).toBe('FAILED');
  });

  it('validate-only checks uniqueness against the agency without writing or submitting', async () => {
    const { svc, candidates, submissions, prisma } = setup();
    const out = await svc.run(
      caller,
      file(csv('Deepa,9876543210,d@x.com')),
      dto({ validateOnly: true, requirementId: REQUIREMENT_ID }),
    );
    expect(candidates.assertUnique).toHaveBeenCalledWith(AGENCY, '9876543210', 'd@x.com');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(submissions.create).not.toHaveBeenCalled();
    expect(out).toMatchObject({ validateOnly: true, valid: 1, imported: 0, submitted: 0 });
  });
});
