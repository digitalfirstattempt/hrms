import {
  BadRequestException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOGO_MAX_BYTES,
  NOTIFICATION_TEMPLATE_DEFAULTS,
  NOTIFICATION_TEMPLATE_KEYS,
  PLATFORM_AGENCY_ID,
  TEMPLATE_PLACEHOLDERS_OF,
} from '@fa/shared';
import { storedFileName } from '../candidates/resume-file.js';
import type { FileStorageService } from '../common/file-storage.service.js';
import { inspectLogo, pdfImageOf } from '../common/logo-image.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AgencyBrandingService,
  EMPTY_FILE,
  NO_FILE,
  NO_LOGO,
} from './agency-branding.service.js';

vi.mock('../common/logo-image.js', () => ({
  inspectLogo: vi.fn(),
  pdfImageOf: vi.fn(),
}));

const AGENCY = 'agency-1';
const OTHER_AGENCY = 'agency-2';
const caller = { id: 'u1', agencyId: AGENCY };
const UPDATED = new Date('2026-12-01T10:00:00Z');

const brandingRow = {
  accentColor: '#1F4E79',
  tagline: 'People first',
  footerNote: 'Thank you',
  logoName: 'logo.png',
  logoMimeType: 'image/png',
  logoSize: 1500,
  logoWidth: 200,
  logoHeight: 80,
  updatedAt: UPDATED,
};

function rig() {
  const templateUpsert = vi.fn();
  const tx = {
    agencyNotificationTemplate: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: templateUpsert,
    },
    agencyBranding: {
      upsert: vi.fn().mockResolvedValue({ id: 'b1' }),
      update: vi.fn().mockResolvedValue({ id: 'b1' }),
    },
    appSettingChange: { create: vi.fn().mockResolvedValue({ id: 'c1' }) },
    $queryRaw: vi.fn().mockResolvedValue([{ logoKey: null, logoSize: null }]),
  };
  const prisma = {
    agency: {
      findUnique: vi.fn().mockResolvedValue({ name: 'Deepa Agency' }),
    },
    agencyBranding: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue(brandingRow),
    },
    agencyNotificationTemplate: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: templateUpsert,
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: vi.fn((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('new-key'),
    write: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
    read: vi.fn().mockResolvedValue(null),
  };
  const limits = { assertWithin: vi.fn().mockResolvedValue(undefined) };
  const service = new AgencyBrandingService(
    prisma as unknown as PrismaService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { service, prisma, tx, storage, limits };
}

const file = (size = 1500) => ({
  originalname: 'My Logo.png',
  size,
  buffer: Buffer.alloc(Math.min(size, 16)),
});

const checked = {
  ok: true as const,
  info: {
    mimeType: 'image/png' as const,
    extension: '.png' as const,
    width: 200,
    height: 80,
  },
};

beforeEach(() => {
  vi.mocked(inspectLogo).mockReset();
  vi.mocked(inspectLogo).mockReturnValue(checked);
  vi.mocked(pdfImageOf).mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('AgencyBrandingService.get and shell', () => {
  it('answers the defaults when the agency has no branding row', async () => {
    const r = rig();
    await expect(r.service.get(caller)).resolves.toEqual({
      agencyName: 'Deepa Agency',
      accentColor: null,
      tagline: null,
      footerNote: null,
      logo: null,
      updatedAt: null,
    });
    expect(r.prisma.agencyBranding.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { agencyId: AGENCY } }),
    );
    expect(r.prisma.agency.findUnique).toHaveBeenCalledWith({
      where: { id: AGENCY },
      select: { name: true },
    });
  });

  it('is 404 when the agency does not exist', async () => {
    const r = rig();
    r.prisma.agency.findUnique.mockResolvedValue(null);
    await expect(r.service.get(caller)).rejects.toThrow(
      new NotFoundException('This agency was not found.'),
    );
  });

  it('returns the saved look and the logo when every logo field is set', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue(brandingRow);
    await expect(r.service.get(caller)).resolves.toEqual({
      agencyName: 'Deepa Agency',
      accentColor: '#1F4E79',
      tagline: 'People first',
      footerNote: 'Thank you',
      logo: {
        fileName: 'logo.png',
        mimeType: 'image/png',
        sizeBytes: 1500,
        width: 200,
        height: 80,
      },
      updatedAt: UPDATED.toISOString(),
    });
  });

  it.each(['logoName', 'logoMimeType', 'logoSize', 'logoWidth', 'logoHeight'])(
    'reports no logo when %s is missing',
    async (field) => {
      const r = rig();
      r.prisma.agencyBranding.findUnique.mockResolvedValue({
        ...brandingRow,
        [field]: null,
      });
      expect((await r.service.get(caller)).logo).toBeNull();
    },
  );

  it('reports any stored type other than PNG as JPEG', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue({
      ...brandingRow,
      logoMimeType: 'image/jpeg',
    });
    expect((await r.service.get(caller)).logo?.mimeType).toBe('image/jpeg');
  });

  it('gives the shell a logo version only when a logo file exists, read for the caller’s agency', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue({
      logoKey: null,
      updatedAt: UPDATED,
    });
    await expect(r.service.shell(caller)).resolves.toEqual({
      agencyName: 'Deepa Agency',
      logoVersion: null,
    });
    r.prisma.agencyBranding.findUnique.mockResolvedValue({
      logoKey: 'k',
      updatedAt: UPDATED,
    });
    await expect(r.service.shell(caller)).resolves.toEqual({
      agencyName: 'Deepa Agency',
      logoVersion: UPDATED.toISOString(),
    });
    expect(r.prisma.agencyBranding.findUnique).toHaveBeenLastCalledWith({
      where: { agencyId: AGENCY },
      select: { logoKey: true, updatedAt: true },
    });
  });

  it('gives the shell no logo version when the agency has no row', async () => {
    const r = rig();
    await expect(r.service.shell(caller)).resolves.toEqual({
      agencyName: 'Deepa Agency',
      logoVersion: null,
    });
  });
});

describe('AgencyBrandingService.update', () => {
  it('upserts this agency’s row with the caller as updater', async () => {
    const r = rig();
    const dto = {
      accentColor: '#112233',
      tagline: 'Hi',
      footerNote: 'Bye',
    };
    await r.service.update(caller, dto);
    expect(r.prisma.agencyBranding.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: AGENCY },
        create: { agencyId: AGENCY, ...dto, updatedById: 'u1' },
        update: { ...dto, updatedById: 'u1' },
      }),
    );
  });

  it('leaves a field out of the write when the body did not send it', async () => {
    const r = rig();
    await r.service.update(caller, { tagline: 'Only this' });
    const update = r.prisma.agencyBranding.upsert.mock.calls[0]?.[0].update;
    expect(update.tagline).toBe('Only this');
    expect(update.accentColor).toBeUndefined();
    expect(update.footerNote).toBeUndefined();
  });

  it('answers with the saved look and the agency name', async () => {
    const r = rig();
    const response = await r.service.update(caller, {
      tagline: 'People first',
    });
    expect(response).toMatchObject({
      agencyName: 'Deepa Agency',
      tagline: 'People first',
      accentColor: '#1F4E79',
    });
  });
});

describe('AgencyBrandingService.uploadLogo', () => {
  it('is 400 without a file', async () => {
    const r = rig();
    await expect(r.service.uploadLogo(caller, undefined)).rejects.toThrow(
      new BadRequestException(NO_FILE),
    );
    expect(NO_FILE).toBe('Send the logo in the "file" field.');
    expect(r.storage.write).not.toHaveBeenCalled();
  });

  it('is 400 for an empty file', async () => {
    const r = rig();
    await expect(r.service.uploadLogo(caller, file(0))).rejects.toThrow(
      new BadRequestException(EMPTY_FILE),
    );
    expect(r.storage.write).not.toHaveBeenCalled();
  });

  it('accepts a file of exactly the size limit and refuses one byte more', async () => {
    const r = rig();
    await expect(
      r.service.uploadLogo(caller, file(LOGO_MAX_BYTES)),
    ).resolves.toBeDefined();
    await expect(
      r.service.uploadLogo(caller, file(LOGO_MAX_BYTES + 1)),
    ).rejects.toThrow(
      new BadRequestException(
        `The logo must be ${LOGO_MAX_BYTES / 1024} KB or smaller.`,
      ),
    );
    expect(r.storage.write).toHaveBeenCalledTimes(1);
  });

  it('is 400 for bytes that are not a supported image, and writes nothing', async () => {
    const r = rig();
    vi.mocked(inspectLogo).mockReturnValue({
      ok: false,
      error: 'The logo must be a PNG or a JPEG image.',
    });
    await expect(r.service.uploadLogo(caller, file())).rejects.toThrow(
      new BadRequestException('The logo must be a PNG or a JPEG image.'),
    );
    expect(r.storage.write).not.toHaveBeenCalled();
    expect(r.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('writes the new file, counts only the growth and switches the row', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old', logoSize: 1000 }]);
    await r.service.uploadLogo(caller, file(1500));
    expect(r.storage.newKey).toHaveBeenCalledWith('.png');
    expect(r.storage.write).toHaveBeenCalledWith('new-key', expect.any(Buffer));
    expect(r.tx.agencyBranding.upsert).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      create: { agencyId: AGENCY, updatedById: 'u1' },
      update: {},
      select: { id: true },
    });
    expect(r.limits.assertWithin).toHaveBeenCalledWith(
      r.tx,
      AGENCY,
      'STORAGE_BYTES',
      500,
    );
    expect(r.tx.agencyBranding.update).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      data: {
        logoKey: 'new-key',
        logoName: storedFileName('My Logo.png', '.png', 'logo'),
        logoMimeType: 'image/png',
        logoSize: 1500,
        logoWidth: 200,
        logoHeight: 80,
        updatedById: 'u1',
      },
      select: { id: true },
    });
  });

  it('counts the whole file when there was no logo before', async () => {
    const r = rig();
    await r.service.uploadLogo(caller, file(1500));
    expect(r.limits.assertWithin).toHaveBeenCalledWith(
      r.tx,
      AGENCY,
      'STORAGE_BYTES',
      1500,
    );
  });

  it('counts a negative growth for a smaller replacement', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old', logoSize: 2000 }]);
    await r.service.uploadLogo(caller, file(500));
    expect(r.limits.assertWithin).toHaveBeenCalledWith(
      r.tx,
      AGENCY,
      'STORAGE_BYTES',
      -1500,
    );
  });

  it('removes the old file only after the switch committed, and never the new one', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old', logoSize: 10 }]);
    const order: string[] = [];
    r.prisma.$transaction.mockImplementation(
      async (cb: (t: typeof r.tx) => Promise<unknown>) => {
        const result = await cb(r.tx);
        order.push('committed');
        return result;
      },
    );
    r.storage.remove.mockImplementation((key: string) => {
      order.push(`remove ${key}`);
      return Promise.resolve();
    });
    await r.service.uploadLogo(caller, file());
    expect(order).toEqual(['committed', 'remove old']);
  });

  it('removes nothing old when there was no previous logo', async () => {
    const r = rig();
    await r.service.uploadLogo(caller, file());
    expect(r.storage.remove).not.toHaveBeenCalled();
  });

  it('removes the new file and rethrows the same error when the switch fails', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old', logoSize: 10 }]);
    const failure = new BadRequestException('Your storage is full.');
    r.limits.assertWithin.mockRejectedValue(failure);
    await expect(r.service.uploadLogo(caller, file())).rejects.toBe(failure);
    expect(r.storage.remove).toHaveBeenCalledTimes(1);
    expect(r.storage.remove).toHaveBeenCalledWith('new-key');
  });

  it('writes the trail row in the same transaction: no logo before', async () => {
    const r = rig();
    await r.service.uploadLogo(caller, file());
    expect(r.tx.appSettingChange.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        settingKey: 'branding.logo',
        fromValue: { logo: false },
        toValue: { logo: true },
        changedById: 'u1',
      },
      select: { id: true },
    });
  });

  it('writes the trail row for a replacement', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old', logoSize: 10 }]);
    await r.service.uploadLogo(caller, file());
    expect(r.tx.appSettingChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fromValue: { logo: true } }),
      }),
    );
  });

  it('removes the new file quietly when the trail row fails, keeping the original error', async () => {
    const r = rig();
    const failure = new Error('db down');
    r.tx.appSettingChange.create.mockRejectedValue(failure);
    r.storage.remove.mockRejectedValue(new Error('disk'));
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await expect(r.service.uploadLogo(caller, file())).rejects.toBe(failure);
    expect(r.storage.remove).toHaveBeenCalledWith('new-key');
  });

  it('answers with the branding of the caller’s agency', async () => {
    const r = rig();
    await r.service.uploadLogo(caller, file());
    expect(r.prisma.agencyBranding.findUnique).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { agencyId: AGENCY } }),
    );
  });
});

describe('AgencyBrandingService.removeLogo', () => {
  it('is 404 when there is no logo and deletes no file', async () => {
    const r = rig();
    await expect(r.service.removeLogo(caller)).rejects.toThrow(
      new NotFoundException(NO_LOGO),
    );
    expect(r.tx.agencyBranding.update).not.toHaveBeenCalled();
    expect(r.storage.remove).not.toHaveBeenCalled();
  });

  it('is 404 when the agency has no branding row at all', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([]);
    await expect(r.service.removeLogo(caller)).rejects.toThrow(
      new NotFoundException(NO_LOGO),
    );
  });

  it('clears every logo column, writes no audit row for the agency’s own act, and deletes the file after commit', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old' }]);
    await r.service.removeLogo(caller);
    expect(r.tx.agencyBranding.update).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      data: {
        logoKey: null,
        logoName: null,
        logoMimeType: null,
        logoSize: null,
        logoWidth: null,
        logoHeight: null,
        updatedById: 'u1',
      },
      select: { id: true },
    });
    expect(r.tx.appSettingChange.create).not.toHaveBeenCalled();
    expect(r.storage.remove).toHaveBeenCalledWith('old');
  });
});

describe('AgencyBrandingService.removeLogoAsPlatform', () => {
  const operator = {
    id: 'op1',
    role: 'BOSS' as const,
    agencyId: PLATFORM_AGENCY_ID,
    platformAdmin: true,
  };

  it.each([
    ['not flagged', { ...operator, platformAdmin: false }],
    ['not an Owner', { ...operator, role: 'MANAGER' as const }],
    ['an Owner of another agency', { ...operator, agencyId: AGENCY }],
  ])('is 403 for someone who is %s, before any read', async (_name, who) => {
    const r = rig();
    await expect(
      r.service.removeLogoAsPlatform(who, OTHER_AGENCY),
    ).rejects.toThrow(
      new ForbiddenException('Only the platform operator may do this.'),
    );
    expect(r.prisma.agency.findUnique).not.toHaveBeenCalled();
    expect(r.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 for an unknown agency before any lock', async () => {
    const r = rig();
    r.prisma.agency.findUnique.mockResolvedValue(null);
    await expect(
      r.service.removeLogoAsPlatform(operator, OTHER_AGENCY),
    ).rejects.toThrow(new NotFoundException('This agency was not found.'));
    expect(r.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is 404 and writes no audit row when the agency has no logo', async () => {
    const r = rig();
    await expect(
      r.service.removeLogoAsPlatform(operator, OTHER_AGENCY),
    ).rejects.toThrow(new NotFoundException(NO_LOGO));
    expect(r.tx.appSettingChange.create).not.toHaveBeenCalled();
    expect(r.storage.remove).not.toHaveBeenCalled();
  });

  it('clears the other agency’s logo, leaves an audit row for that agency, and deletes the file', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old' }]);
    await r.service.removeLogoAsPlatform(operator, OTHER_AGENCY);
    expect(r.tx.agencyBranding.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { agencyId: OTHER_AGENCY },
        data: expect.objectContaining({ logoKey: null, updatedById: 'op1' }),
      }),
    );
    expect(r.tx.appSettingChange.create).toHaveBeenCalledWith({
      data: {
        agencyId: OTHER_AGENCY,
        settingKey: 'branding.logo',
        fromValue: { logo: true },
        toValue: { logo: false },
        changedById: 'op1',
      },
      select: { id: true },
    });
    expect(r.storage.remove).toHaveBeenCalledWith('old');
    expect(r.prisma.agency.findUnique).toHaveBeenCalledWith({
      where: { id: OTHER_AGENCY },
      select: { name: true },
    });
  });
});

describe('AgencyBrandingService.readLogo', () => {
  const stored = {
    logoKey: 'k',
    logoName: 'logo.png',
    logoMimeType: 'image/png',
  };

  it.each(['logoKey', 'logoName', 'logoMimeType'])(
    'is 404 when %s is missing, and reads no file',
    async (field) => {
      const r = rig();
      r.prisma.agencyBranding.findUnique.mockResolvedValue({
        ...stored,
        [field]: null,
      });
      await expect(r.service.readLogo(caller)).rejects.toThrow(
        new NotFoundException(NO_LOGO),
      );
      expect(r.storage.read).not.toHaveBeenCalled();
    },
  );

  it('is 404 when the agency has no row', async () => {
    const r = rig();
    await expect(r.service.readLogo(caller)).rejects.toThrow(
      new NotFoundException(NO_LOGO),
    );
  });

  it('is 404 when the file is gone from storage', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue(stored);
    r.storage.read.mockResolvedValue(null);
    await expect(r.service.readLogo(caller)).rejects.toThrow(
      new NotFoundException(NO_LOGO),
    );
  });

  it('streams the file with the stored name, type and the size storage reports', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue(stored);
    const stream = Readable.from([Buffer.from('x')]);
    r.storage.read.mockResolvedValue({ stream, size: 1234 });
    await expect(r.service.readLogo(caller)).resolves.toEqual({
      stream,
      fileName: 'logo.png',
      mimeType: 'image/png',
      sizeBytes: 1234,
    });
    expect(r.prisma.agencyBranding.findUnique).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      select: { logoKey: true, logoName: true, logoMimeType: true },
    });
    expect(r.storage.read).toHaveBeenCalledWith('k');
  });
});

describe('AgencyBrandingService.invoiceBranding', () => {
  const full = {
    accentColor: '#1F4E79',
    tagline: 'People first',
    footerNote: 'Thank you',
    logoKey: 'k',
    logoWidth: 200,
    logoHeight: 80,
  };

  it('is null when the agency has no row', async () => {
    const r = rig();
    await expect(r.service.invoiceBranding(caller)).resolves.toBeNull();
  });

  it('is null when nothing is set and there is no logo', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue({
      ...full,
      accentColor: null,
      tagline: null,
      footerNote: null,
      logoKey: null,
    });
    await expect(r.service.invoiceBranding(caller)).resolves.toBeNull();
  });

  it('reads the logo bytes into PDF image data with its size', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue(full);
    r.storage.read.mockResolvedValue({
      stream: Readable.from([Buffer.from('ab'), Buffer.from('cd')]),
      size: 4,
    });
    const image = { marker: 'pdf-image' };
    vi.mocked(pdfImageOf).mockReturnValue(image as never);
    await expect(r.service.invoiceBranding(caller)).resolves.toEqual({
      logo: { data: image, width: 200, height: 80 },
      accentColor: '#1F4E79',
      tagline: 'People first',
      footerNote: 'Thank you',
    });
    expect(vi.mocked(pdfImageOf).mock.calls[0]?.[0].toString()).toBe('abcd');
  });

  it('keeps the text and logs the agency and error name when the logo file is missing', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue(full);
    r.storage.read.mockResolvedValue(null);
    await expect(r.service.invoiceBranding(caller)).resolves.toEqual({
      logo: null,
      accentColor: '#1F4E79',
      tagline: 'People first',
      footerNote: 'Thank you',
    });
    expect(error).toHaveBeenCalledWith(
      `The logo of agency ${AGENCY} could not be read for an invoice: Error`,
    );
  });

  it.each([
    ['width', { logoWidth: 0 }],
    ['height', { logoHeight: 0 }],
  ])(
    'skips the logo and reads no file when its %s is zero',
    async (_n, over) => {
      const r = rig();
      r.prisma.agencyBranding.findUnique.mockResolvedValue({
        ...full,
        ...over,
      });
      const result = await r.service.invoiceBranding(caller);
      expect(r.storage.read).not.toHaveBeenCalled();
      expect(result).toMatchObject({ logo: null, tagline: 'People first' });
    },
  );

  it('is null when only an unreadable logo was set', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue({
      ...full,
      accentColor: null,
      tagline: null,
      footerNote: null,
    });
    await expect(r.service.invoiceBranding(caller)).resolves.toBeNull();
  });
});

describe('AgencyBrandingService templates', () => {
  it('lists every key with the agency’s own wording or the shipped default, scoped to the agency', async () => {
    const r = rig();
    r.prisma.agencyNotificationTemplate.findMany.mockResolvedValue([
      {
        key: 'INVOICE_EMAIL',
        subject: 'Bill {{invoiceNumber}}',
        body: 'Hi {{contactName}}',
        updatedAt: UPDATED,
      },
    ]);
    const { items } = await r.service.templates(caller);
    expect(r.prisma.agencyNotificationTemplate.findMany).toHaveBeenCalledWith({
      where: { agencyId: AGENCY },
      select: { key: true, subject: true, body: true, updatedAt: true },
    });
    expect(items.map((i) => i.key)).toEqual([...NOTIFICATION_TEMPLATE_KEYS]);
    const own = items[0];
    expect(own).toMatchObject({
      isDefault: false,
      subject: 'Bill {{invoiceNumber}}',
      body: 'Hi {{contactName}}',
      updatedAt: UPDATED.toISOString(),
    });
    expect(own?.previewSubject).not.toContain('{{');
    expect(own?.placeholders.map((p) => p.name)).toEqual([
      ...TEMPLATE_PLACEHOLDERS_OF.INVOICE_EMAIL,
    ]);
    for (const item of items.slice(1)) {
      expect(item).toMatchObject({ isDefault: true, updatedAt: null });
      expect(item.subject).toBe(
        NOTIFICATION_TEMPLATE_DEFAULTS[item.key].subject,
      );
      expect(item.defaultBody).toBe(
        NOTIFICATION_TEMPLATE_DEFAULTS[item.key].body,
      );
    }
  });

  it('rejects a subject that spans two lines and does not also list its unknown names', async () => {
    const r = rig();
    const failure = await r.service
      .setTemplate(caller, 'INVOICE_EMAIL', {
        subject: 'a\n{{nope}}',
        body: 'ok',
      })
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(BadRequestException);
    const response = (failure as BadRequestException).getResponse() as {
      fields: Record<string, string[]>;
    };
    expect(response.fields).toEqual({
      subject: ['The subject must be one line.'],
    });
    expect(r.prisma.agencyNotificationTemplate.upsert).not.toHaveBeenCalled();
  });

  it('names an unknown placeholder of the subject and lists the allowed ones', async () => {
    const r = rig();
    const failure = await r.service
      .setTemplate(caller, 'SCHEDULED_REPORT_EMAIL', {
        subject: 'Hello {{foo}}',
        body: 'ok',
      })
      .catch((e: unknown) => e);
    const response = (failure as BadRequestException).getResponse() as {
      fields: Record<string, string[]>;
    };
    expect(Object.keys(response.fields)).toEqual(['subject']);
    expect(response.fields['subject']?.[0]).toBe(
      '{{foo}} is not filled in by this mail. Use only {{agencyName}}, {{reportTitle}}, {{fromDate}}, {{toDate}}, {{rowCount}}.',
    );
  });

  it('reports subject and body together, with “are” for several names', async () => {
    const r = rig();
    const failure = await r.service
      .setTemplate(caller, 'OFFER_LETTER_EMAIL', {
        subject: '{{foo}}',
        body: '{{bar}} and {{baz}}',
      })
      .catch((e: unknown) => e);
    const response = (failure as BadRequestException).getResponse() as {
      fields: Record<string, string[]>;
    };
    expect(Object.keys(response.fields).sort()).toEqual(['body', 'subject']);
    expect(response.fields['body']?.[0]).toMatch(
      /^\{\{bar\}\}, \{\{baz\}\} are not filled in by this mail\./,
    );
    expect(response.fields['subject']?.[0]).toMatch(
      /^\{\{foo\}\} is not filled in/,
    );
  });

  it('upserts by agency and key, with the caller as updater', async () => {
    const r = rig();
    r.prisma.agencyNotificationTemplate.upsert.mockResolvedValue({
      key: 'INVOICE_EMAIL',
      subject: 'Bill {{invoiceNumber}}',
      body: 'Hi {{contactName}}',
      updatedAt: UPDATED,
    });
    const response = await r.service.setTemplate(caller, 'INVOICE_EMAIL', {
      subject: 'Bill {{invoiceNumber}}',
      body: 'Hi {{contactName}}',
    });
    const values = {
      subject: 'Bill {{invoiceNumber}}',
      body: 'Hi {{contactName}}',
      updatedById: 'u1',
    };
    expect(r.prisma.agencyNotificationTemplate.upsert).toHaveBeenCalledWith({
      where: { agencyId_key: { agencyId: AGENCY, key: 'INVOICE_EMAIL' } },
      create: { agencyId: AGENCY, key: 'INVOICE_EMAIL', ...values },
      update: values,
      select: { key: true, subject: true, body: true, updatedAt: true },
    });
    expect(response).toMatchObject({
      key: 'INVOICE_EMAIL',
      isDefault: false,
      updatedAt: UPDATED.toISOString(),
    });
  });

  it('writes a trail row with the default as the old value on a first save', async () => {
    const r = rig();
    r.prisma.agencyNotificationTemplate.upsert.mockResolvedValue({
      key: 'INVOICE_EMAIL',
      subject: 'S',
      body: 'B',
      updatedAt: UPDATED,
    });
    await r.service.setTemplate(caller, 'INVOICE_EMAIL', {
      subject: 'S',
      body: 'B',
    });
    expect(r.tx.agencyNotificationTemplate.findUnique).toHaveBeenCalledWith({
      where: { agencyId_key: { agencyId: AGENCY, key: 'INVOICE_EMAIL' } },
      select: { subject: true, body: true },
    });
    expect(r.tx.appSettingChange.create).toHaveBeenCalledWith({
      data: {
        agencyId: AGENCY,
        settingKey: 'branding.template.INVOICE_EMAIL',
        fromValue: { default: true },
        toValue: { subject: 'S', body: 'B' },
        changedById: 'u1',
      },
      select: { id: true },
    });
  });

  it('writes the previous wording as the old value on an edit', async () => {
    const r = rig();
    r.tx.agencyNotificationTemplate.findUnique.mockResolvedValue({
      subject: 'Old',
      body: 'Older',
    });
    r.prisma.agencyNotificationTemplate.upsert.mockResolvedValue({
      key: 'INVOICE_EMAIL',
      subject: 'S',
      body: 'B',
      updatedAt: UPDATED,
    });
    await r.service.setTemplate(caller, 'INVOICE_EMAIL', {
      subject: 'S',
      body: 'B',
    });
    expect(r.tx.appSettingChange.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fromValue: { subject: 'Old', body: 'Older' },
        }),
      }),
    );
  });

  it('writes no trail row when the text is rejected', async () => {
    const r = rig();
    await r.service
      .setTemplate(caller, 'INVOICE_EMAIL', { subject: '{{x}}', body: 'b' })
      .catch(() => undefined);
    expect(r.tx.appSettingChange.create).not.toHaveBeenCalled();
  });

  it('resets by deleting only this agency’s row for the key', async () => {
    const r = rig();
    const response = await r.service.resetTemplate(caller, 'INVOICE_EMAIL');
    expect(r.prisma.agencyNotificationTemplate.deleteMany).toHaveBeenCalledWith(
      {
        where: { agencyId: AGENCY, key: 'INVOICE_EMAIL' },
      },
    );
    expect(response).toMatchObject({
      isDefault: true,
      updatedAt: null,
      subject: NOTIFICATION_TEMPLATE_DEFAULTS.INVOICE_EMAIL.subject,
    });
  });
});

describe('AgencyBrandingService.wording', () => {
  it('uses the agency’s row first', async () => {
    const r = rig();
    r.prisma.agencyNotificationTemplate.findUnique.mockResolvedValue({
      subject: 'own subject',
      body: 'own body',
    });
    await expect(
      r.service.wording(caller, 'INVOICE_EMAIL', {
        subject: 'fallback',
        body: 'fb',
      }),
    ).resolves.toEqual({
      agencyName: 'Deepa Agency',
      subject: 'own subject',
      body: 'own body',
    });
    expect(r.prisma.agencyNotificationTemplate.findUnique).toHaveBeenCalledWith(
      {
        where: { agencyId_key: { agencyId: AGENCY, key: 'INVOICE_EMAIL' } },
        select: { subject: true, body: true },
      },
    );
  });

  it('then the fallback, then the shipped default', async () => {
    const r = rig();
    await expect(
      r.service.wording(caller, 'OFFER_LETTER_EMAIL', {
        subject: 'fallback',
        body: 'fb',
      }),
    ).resolves.toEqual({
      agencyName: 'Deepa Agency',
      subject: 'fallback',
      body: 'fb',
    });
    await expect(
      r.service.wording(caller, 'OFFER_LETTER_EMAIL'),
    ).resolves.toEqual({
      agencyName: 'Deepa Agency',
      ...NOTIFICATION_TEMPLATE_DEFAULTS.OFFER_LETTER_EMAIL,
    });
  });

  it('is 404 for a missing agency even when a template row exists', async () => {
    const r = rig();
    r.prisma.agency.findUnique.mockResolvedValue(null);
    r.prisma.agencyNotificationTemplate.findUnique.mockResolvedValue({
      subject: 's',
      body: 'b',
    });
    await expect(r.service.wording(caller, 'INVOICE_EMAIL')).rejects.toThrow(
      new NotFoundException('This agency was not found.'),
    );
  });
});

describe('AgencyBrandingService.agencyName', () => {
  it("reads the name of the caller's own agency", async () => {
    const r = rig();
    await expect(r.service.agencyName(caller)).resolves.toBe('Deepa Agency');
    expect(r.prisma.agency.findUnique).toHaveBeenCalledWith({
      where: { id: caller.agencyId },
      select: { name: true },
    });
  });
});

describe('AgencyBrandingService extra branches', () => {
  it('clears accent colour, tagline and footer with an explicit null', async () => {
    const r = rig();
    r.prisma.agencyBranding.upsert.mockResolvedValue({
      ...brandingRow,
      accentColor: null,
      tagline: null,
      footerNote: null,
    });
    const response = await r.service.update(caller, {
      accentColor: null,
      tagline: null,
      footerNote: null,
    });
    const arg = r.prisma.agencyBranding.upsert.mock.calls[0]?.[0];
    expect(arg.create).toEqual({
      agencyId: AGENCY,
      accentColor: null,
      tagline: null,
      footerNote: null,
      updatedById: 'u1',
    });
    expect(arg.update).toEqual({
      accentColor: null,
      tagline: null,
      footerNote: null,
      updatedById: 'u1',
    });
    expect(response).toMatchObject({
      accentColor: null,
      tagline: null,
      footerNote: null,
    });
  });

  it('counts the whole file and removes no old file when the locked read returns no row', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([]);
    await r.service.uploadLogo(caller, file(1500));
    expect(r.limits.assertWithin).toHaveBeenCalledWith(
      r.tx,
      AGENCY,
      'STORAGE_BYTES',
      1500,
    );
    expect(r.storage.remove).not.toHaveBeenCalled();
  });

  it('keeps a failed delete of the old file from failing an upload that already committed', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old', logoSize: 10 }]);
    r.storage.remove.mockRejectedValue(new Error('EACCES /var/data/old'));
    await expect(r.service.uploadLogo(caller, file())).resolves.toMatchObject({
      agencyName: 'Deepa Agency',
    });
    expect(error).toHaveBeenCalledWith(
      'A logo file of agency agency-1 could not be deleted: Error',
    );
  });

  it('keeps a failed delete of the old file from failing a removal that already committed', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old' }]);
    r.storage.remove.mockRejectedValue('disk gone');
    await expect(r.service.removeLogo(caller)).resolves.toMatchObject({
      agencyName: 'Deepa Agency',
    });
    expect(error).toHaveBeenCalledWith(
      'A logo file of agency agency-1 could not be deleted: unknown error',
    );
  });

  it('rethrows the switch error even when removing the new file fails too', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const r = rig();
    const failure = new BadRequestException('Your storage is full.');
    r.limits.assertWithin.mockRejectedValue(failure);
    r.storage.remove.mockRejectedValue(new Error('EACCES'));
    await expect(r.service.uploadLogo(caller, file())).rejects.toBe(failure);
  });

  it('prints a logo with no text', async () => {
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue({
      accentColor: null,
      tagline: null,
      footerNote: null,
      logoKey: 'k',
      logoWidth: 200,
      logoHeight: 80,
    });
    r.storage.read.mockResolvedValue({
      stream: Readable.from([Buffer.from('ab')]),
      size: 2,
    });
    const image = { marker: 'pdf-image' };
    vi.mocked(pdfImageOf).mockReturnValue(image as never);
    await expect(r.service.invoiceBranding(caller)).resolves.toEqual({
      logo: { data: image, width: 200, height: 80 },
      accentColor: null,
      tagline: null,
      footerNote: null,
    });
  });

  it('names a non-Error logo read failure as plain error in the log', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const r = rig();
    r.prisma.agencyBranding.findUnique.mockResolvedValue({
      accentColor: '#1F4E79',
      tagline: null,
      footerNote: null,
      logoKey: 'k',
      logoWidth: 200,
      logoHeight: 80,
    });
    r.storage.read.mockRejectedValue('x');
    await expect(r.service.invoiceBranding(caller)).resolves.toMatchObject({
      logo: null,
      accentColor: '#1F4E79',
    });
    expect(error).toHaveBeenCalledWith(
      `The logo of agency ${AGENCY} could not be read for an invoice: error`,
    );
  });

  it('reports a two-line subject and an unknown body name together, each under its own field', async () => {
    const r = rig();
    const failure = await r.service
      .setTemplate(caller, 'INVOICE_EMAIL', {
        subject: 'a\nb',
        body: '{{nope}}',
      })
      .catch((e: unknown) => e);
    const response = (failure as BadRequestException).getResponse() as {
      fields: Record<string, string[]>;
    };
    expect(response.fields['subject']).toEqual([
      'The subject must be one line.',
    ]);
    expect(response.fields['body']?.[0]).toMatch(
      /^\{\{nope\}\} is not filled in by this mail\. Use only /,
    );
    expect(r.prisma.agencyNotificationTemplate.upsert).not.toHaveBeenCalled();
  });

  it('saves a template that uses no placeholder', async () => {
    const r = rig();
    r.prisma.agencyNotificationTemplate.upsert.mockResolvedValue({
      key: 'INVOICE_EMAIL',
      subject: 'Hello',
      body: 'Hi',
      updatedAt: UPDATED,
    });
    const response = await r.service.setTemplate(caller, 'INVOICE_EMAIL', {
      subject: 'Hello',
      body: 'Hi',
    });
    expect(r.prisma.agencyNotificationTemplate.upsert).toHaveBeenCalledTimes(1);
    expect(response).toMatchObject({ subject: 'Hello', isDefault: false });
  });

  it('writes the audit row in the same transaction as the logo clear for a platform removal', async () => {
    const r = rig();
    r.tx.$queryRaw.mockResolvedValue([{ logoKey: 'old' }]);
    const order: string[] = [];
    r.tx.agencyBranding.update.mockImplementation(() => {
      order.push('clear');
      return Promise.resolve({ id: 'b1' });
    });
    r.tx.appSettingChange.create.mockImplementation(() => {
      order.push('audit');
      return Promise.resolve({ id: 'c1' });
    });
    await r.service.removeLogoAsPlatform(
      {
        id: 'p1',
        role: 'BOSS',
        agencyId: PLATFORM_AGENCY_ID,
        platformAdmin: true,
      } as never,
      OTHER_AGENCY,
    );
    expect(order).toEqual(['clear', 'audit']);
    expect(r.prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
