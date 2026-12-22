import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OnboardingPublicService } from './onboarding-public.service.js';
import { newOnboardingToken } from './onboarding-token.js';

const NOW = new Date('2026-11-05T10:00:00Z');
const PDF = Buffer.from('%PDF-1.7\nDeepa\n');
const file = (name: string, buffer = PDF) => ({
  originalname: name,
  size: buffer.length,
  buffer,
});

const open = {
  id: 'invite-1',
  createdBy: { agency: { name: 'Deepa Staffing' } },
  companyHint: 'Deepa Textiles',
  expiresAt: new Date(NOW.getTime() + 1000),
  revokedAt: null,
  submission: null as { id: string; status: string; code: number } | null,
};
const details = {
  companyName: 'Deepa Textiles',
  contacts: [{ name: 'Deepa' }, { name: 'Deepa Two', email: 'd@example.test' }],
};

describe('OnboardingPublicService', () => {
  let inviteFindUnique: ReturnType<typeof vi.fn>;
  let txInviteFind: ReturnType<typeof vi.fn>;
  let submissionCreate: ReturnType<typeof vi.fn>;
  let submissionFind: ReturnType<typeof vi.fn>;
  let docCount: ReturnType<typeof vi.fn>;
  let docCreate: ReturnType<typeof vi.fn>;
  let storage: {
    newKey: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let service: OnboardingPublicService;
  const token = newOnboardingToken();

  beforeEach(() => {
    inviteFindUnique = vi.fn().mockResolvedValue(open);
    txInviteFind = vi.fn().mockResolvedValue({
      revokedAt: null,
      expiresAt: open.expiresAt,
      createdBy: { agencyId: 'agency-1' },
      submission: null,
    });
    submissionCreate = vi.fn().mockResolvedValue({ code: 7 });
    submissionFind = vi.fn().mockResolvedValue({ status: 'PENDING' });
    docCount = vi.fn().mockResolvedValue(0);
    docCreate = vi.fn().mockResolvedValue({});
    storage = {
      newKey: vi
        .fn()
        .mockReturnValue('00000000-0000-4000-8000-000000000001.pdf'),
      write: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      clientOnboardingInvite: { findUnique: txInviteFind },
      clientOnboardingSubmission: {
        create: submissionCreate,
        findUniqueOrThrow: submissionFind,
      },
      clientOnboardingDocument: { count: docCount, create: docCreate },
    };
    const prisma = {
      clientOnboardingInvite: { findUnique: inviteFindUnique },
      clientOnboardingDocument: { count: vi.fn().mockResolvedValue(3) },
      $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(tx)),
    } as unknown as PrismaService;
    service = new OnboardingPublicService(
      prisma,
      storage as unknown as FileStorageService,
      { assertWithin: vi.fn().mockResolvedValue(undefined) } as never,
    );
  });

  describe('link', () => {
    it('greets and reports the state of the form', async () => {
      expect(await service.link(token, NOW)).toEqual({
        agencyName: 'Deepa Staffing',
        companyHint: 'Deepa Textiles',
        expiresAt: open.expiresAt.toISOString(),
        submitted: false,
        documentCount: 0,
        maxDocuments: 10,
      });
      inviteFindUnique.mockResolvedValue({
        ...open,
        submission: { id: 's', status: 'PENDING', code: 1 },
      });
      expect(await service.link(token, NOW)).toMatchObject({
        submitted: true,
        documentCount: 3,
      });
    });

    it.each([
      ['unknown', null],
      ['revoked', { ...open, revokedAt: NOW }],
      ['expired', { ...open, expiresAt: NOW }],
      [
        'decided',
        { ...open, submission: { id: 's', status: 'APPROVED', code: 1 } },
      ],
    ])('answers the one 404 for a %s link', async (_name, row) => {
      inviteFindUnique.mockResolvedValue(row);
      await expect(service.link(token, NOW)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('submit', () => {
    it('writes the submission with the first contact as the main one', async () => {
      expect(await service.submit(token, details as never, NOW)).toEqual({
        reference: 'ONB-0007',
      });
      const data = submissionCreate.mock.calls[0]![0].data;
      expect(data.inviteId).toBe('invite-1');
      expect(
        data.contacts.create.map((c: { isPrimary: boolean }) => c.isPrimary),
      ).toEqual([true, false]);
      expect(data.industry).toBeNull();
    });

    it('is 409 when the details are already in, from the check or from the unique index', async () => {
      txInviteFind.mockResolvedValue({
        revokedAt: null,
        expiresAt: open.expiresAt,
        submission: { id: 's' },
      });
      await expect(
        service.submit(token, details as never, NOW),
      ).rejects.toBeInstanceOf(ConflictException);
      txInviteFind.mockResolvedValue({
        revokedAt: null,
        expiresAt: open.expiresAt,
        submission: null,
      });
      submissionCreate.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.submit(token, details as never, NOW),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('is 404 when the link was revoked under the lock, and rethrows other errors', async () => {
      txInviteFind.mockResolvedValue({
        revokedAt: NOW,
        expiresAt: open.expiresAt,
        submission: null,
      });
      await expect(
        service.submit(token, details as never, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      txInviteFind.mockResolvedValue(null);
      await expect(
        service.submit(token, details as never, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      txInviteFind.mockResolvedValue({
        revokedAt: null,
        expiresAt: open.expiresAt,
        submission: null,
      });
      submissionCreate.mockRejectedValue(new Error('db down'));
      await expect(
        service.submit(token, details as never, NOW),
      ).rejects.toThrow('db down');
    });
  });

  describe('upload', () => {
    beforeEach(() => {
      inviteFindUnique.mockResolvedValue({
        ...open,
        submission: { id: 'sub-1', status: 'PENDING', code: 1 },
      });
    });

    it('stores the file and a row with the checked type', async () => {
      const res = await service.upload(
        token,
        'GST_CERTIFICATE',
        file('C:\\x\\gst.pdf'),
        NOW,
      );
      expect(res).toEqual({
        kind: 'GST_CERTIFICATE',
        fileName: 'gst.pdf',
        sizeBytes: PDF.length,
      });
      expect(docCreate.mock.calls[0]![0].data).toMatchObject({
        submissionId: 'sub-1',
        mimeType: 'application/pdf',
      });
      expect(storage.remove).not.toHaveBeenCalled();
    });

    it('needs the details first', async () => {
      inviteFindUnique.mockResolvedValue(open);
      await expect(
        service.upload(token, 'OTHER', file('a.pdf'), NOW),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses no file, empty, too big and wrong types before writing anything', async () => {
      const bad = [
        undefined,
        file('a.pdf', Buffer.alloc(0)),
        file('a.pdf', Buffer.alloc(EMPLOYEE_DOCUMENT_MAX_BYTES + 1, 1)),
        file('a.pdf', Buffer.from('not a pdf')),
        file('a.exe'),
      ];
      for (const f of bad) {
        await expect(
          service.upload(token, 'OTHER', f, NOW),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(storage.write).not.toHaveBeenCalled();
    });

    it('is 404 and keeps no file when the link was revoked or expired under the lock', async () => {
      for (const fresh of [
        { revokedAt: NOW, expiresAt: open.expiresAt },
        { revokedAt: null, expiresAt: NOW },
        null,
      ]) {
        txInviteFind.mockResolvedValueOnce(fresh);
        await expect(
          service.upload(token, 'OTHER', file('a.pdf'), NOW),
        ).rejects.toBeInstanceOf(NotFoundException);
      }
      expect(docCreate).not.toHaveBeenCalled();
      expect(storage.remove).toHaveBeenCalledTimes(3);
    });

    it('removes the file when the row is refused: cap reached, decided meanwhile or a database error', async () => {
      docCount.mockResolvedValue(10);
      await expect(
        service.upload(token, 'OTHER', file('a.pdf'), NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
      docCount.mockResolvedValue(0);
      submissionFind.mockResolvedValue({ status: 'APPROVED' });
      await expect(
        service.upload(token, 'OTHER', file('a.pdf'), NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      submissionFind.mockResolvedValue({ status: 'PENDING' });
      txInviteFind.mockResolvedValue({
        revokedAt: null,
        expiresAt: open.expiresAt,
        createdBy: { agencyId: 'agency-1' },
      });
      docCreate.mockRejectedValue(new Error('db down'));
      await expect(
        service.upload(token, 'OTHER', file('a.pdf'), NOW),
      ).rejects.toThrow('db down');
      expect(storage.remove).toHaveBeenCalledTimes(3);
    });

    it('rethrows the original error when removing the orphan file also fails', async () => {
      docCount.mockResolvedValue(10);
      storage.remove.mockRejectedValue(new Error('disk busy'));
      await expect(
        service.upload(token, 'OTHER', file('a.pdf'), NOW),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(storage.remove).toHaveBeenCalledTimes(1);
    });
  });
});
