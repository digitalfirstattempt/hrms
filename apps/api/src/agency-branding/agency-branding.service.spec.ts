import { Readable } from 'node:stream';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  LOGO_MAX_BYTES,
  NOTIFICATION_TEMPLATE_DEFAULTS,
  NOTIFICATION_TEMPLATE_KEYS,
  PLATFORM_AGENCY_ID,
} from '@fa/shared';
import type { FileStorageService } from '../common/file-storage.service.js';
import type { LimitsService } from '../limits/limits.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const logo = vi.hoisted(() => ({ inspectLogo: vi.fn(), pdfImageOf: vi.fn() }));
vi.mock('../common/logo-image.js', () => logo);

import { AgencyBrandingService, EMPTY_FILE, NO_FILE, NO_LOGO } from './agency-branding.service.js';

const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const OTHER = '00000000-0000-4000-8000-0000000000bb';
const caller = { id: 'u-1', agencyId: AGENCY };
const NOW = new Date('2026-11-13T06:00:00Z');

function row(over: Record<string, unknown> = {}) {
  return {
    accentColor: '#1F4E79',
    tagline: 'Hiring done right',
    footerNote: 'Thanks',
    logoName: 'logo.png',
    logoMimeType: 'image/png',
    logoSize: 100,
    logoWidth: 10,
    logoHeight: 20,
    updatedAt: NOW,
    ...over,
  };
}

function setup() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ logoKey: 'old-key', logoSize: 40 }]),
    agencyBranding: { upsert: vi.fn(), update: vi.fn() },
    appSettingChange: { create: vi.fn() },
  };
  const db = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    agency: { findUnique: vi.fn().mockResolvedValue({ name: 'Acme Staffing' }) },
    agencyBranding: {
      findUnique: vi.fn().mockResolvedValue(row()),
      upsert: vi.fn().mockResolvedValue(row()),
    },
    agencyNotificationTemplate: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  };
  const storage = {
    newKey: vi.fn().mockReturnValue('new-key'),
    write: vi.fn(),
    remove: vi.fn(),
    read: vi.fn(),
  };
  const limits = { assertWithin: vi.fn() };
  const service = new AgencyBrandingService(
    db as unknown as PrismaService,
    storage as unknown as FileStorageService,
    limits as unknown as LimitsService,
  );
  return { service, db, tx, storage, limits };
}

const png = (size = 100) => ({
  buffer: Buffer.alloc(size, 1),
  size,
  originalname: 'My Logo.png',
});

beforeEach(() => {
  vi.clearAllMocks();
  logo.inspectLogo.mockReturnValue({
    ok: true,
    info: { extension: 'png', mimeType: 'image/png', width: 10, height: 20 },
  });
  logo.pdfImageOf.mockReturnValue({ kind: 'jpeg' });
});

describe('get / shell / update', () => {
  it('reads the branding of the caller agency only', async () => {
    const { service, db } = setup();
    const out = await service.get(caller);
    expect(db.agencyBranding.findUnique.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
    expect(db.agency.findUnique.mock.calls[0][0].where).toEqual({ id: AGENCY });
    expect(out).toMatchObject({
      agencyName: 'Acme Staffing',
      accentColor: '#1F4E79',
      logo: { fileName: 'logo.png', mimeType: 'image/png', sizeBytes: 100, width: 10, height: 20 },
      updatedAt: NOW.toISOString(),
    });
  });

  it('answers an empty look for an agency that has set nothing', async () => {
    const { service, db } = setup();
    db.agencyBranding.findUnique.mockResolvedValue(null);
    expect(await service.get(caller)).toEqual({
      agencyName: 'Acme Staffing',
      accentColor: null,
      tagline: null,
      footerNote: null,
      logo: null,
      updatedAt: null,
    });
  });

  it('shows no logo when one of the logo columns is missing, and reports a jpeg for any non-png type', async () => {
    const { service, db } = setup();
    db.agencyBranding.findUnique.mockResolvedValue(row({ logoWidth: null }));
    expect((await service.get(caller)).logo).toBeNull();
    db.agencyBranding.findUnique.mockResolvedValue(row({ logoMimeType: 'image/jpeg' }));
    expect((await service.get(caller)).logo?.mimeType).toBe('image/jpeg');
  });

  it('answers 404 when the agency row is gone', async () => {
    const { service, db } = setup();
    db.agency.findUnique.mockResolvedValue(null);
    await expect(service.get(caller)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('gives the shell a logo version only while a logo exists', async () => {
    const { service, db } = setup();
    db.agencyBranding.findUnique.mockResolvedValue({ logoKey: 'k', updatedAt: NOW });
    expect(await service.shell(caller)).toEqual({
      agencyName: 'Acme Staffing',
      logoVersion: NOW.toISOString(),
    });
    db.agencyBranding.findUnique.mockResolvedValue({ logoKey: null, updatedAt: NOW });
    expect((await service.shell(caller)).logoVersion).toBeNull();
    db.agencyBranding.findUnique.mockResolvedValue(null);
    expect((await service.shell(caller)).logoVersion).toBeNull();
  });

  it('upserts on the caller agency with the caller as updater', async () => {
    const { service, db } = setup();
    await service.update(caller, { accentColor: '#000000', tagline: null } as never);
    const arg = db.agencyBranding.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ agencyId: AGENCY });
    expect(arg.create).toMatchObject({ agencyId: AGENCY, accentColor: '#000000', updatedById: 'u-1' });
    expect(arg.update).toMatchObject({ tagline: null, updatedById: 'u-1' });
  });
});

describe('uploadLogo', () => {
  it('refuses a missing, empty and oversize file with plain sentences', async () => {
    const { service, storage } = setup();
    await expect(service.uploadLogo(caller, undefined)).rejects.toThrow(NO_FILE);
    await expect(service.uploadLogo(caller, png(0) as never)).rejects.toThrow(EMPTY_FILE);
    await expect(
      service.uploadLogo(caller, png(LOGO_MAX_BYTES + 1) as never),
    ).rejects.toThrow(/KB or smaller/);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('refuses bytes that are not a usable image and writes nothing', async () => {
    const { service, storage } = setup();
    logo.inspectLogo.mockReturnValue({ ok: false, error: 'Not an image.' });
    await expect(service.uploadLogo(caller, png() as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('writes the new file, counts only the growth against storage, switches the row and removes the old file', async () => {
    const { service, tx, storage, limits } = setup();
    await service.uploadLogo(caller, png(100) as never);
    expect(storage.write).toHaveBeenCalledWith('new-key', expect.any(Buffer));
    expect(limits.assertWithin).toHaveBeenCalledWith(tx, AGENCY, 'STORAGE_BYTES', 60);
    const data = tx.agencyBranding.update.mock.calls[0][0].data;
    expect(data).toMatchObject({
      logoKey: 'new-key',
      logoMimeType: 'image/png',
      logoSize: 100,
      logoWidth: 10,
      logoHeight: 20,
      updatedById: 'u-1',
    });
    expect(storage.remove).toHaveBeenCalledWith('old-key');
  });

  it('counts the whole file when there was no logo before and removes nothing old', async () => {
    const { service, tx, storage, limits } = setup();
    tx.$queryRaw.mockResolvedValue([]);
    await service.uploadLogo(caller, png(100) as never);
    expect(limits.assertWithin).toHaveBeenCalledWith(tx, AGENCY, 'STORAGE_BYTES', 100);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('removes the new file again and rethrows when the switch fails (storage full)', async () => {
    const { service, storage, limits } = setup();
    limits.assertWithin.mockRejectedValue(new ForbiddenException('Storage is full.'));
    await expect(service.uploadLogo(caller, png() as never)).rejects.toThrow('Storage is full.');
    expect(storage.remove).toHaveBeenCalledWith('new-key');
    expect(storage.remove).not.toHaveBeenCalledWith('old-key');
  });
});

describe('removeLogo', () => {
  it('clears every logo column under a row lock and deletes the file', async () => {
    const { service, tx, storage } = setup();
    await service.removeLogo(caller);
    expect(tx.agencyBranding.update.mock.calls[0][0].data).toEqual({
      logoKey: null,
      logoName: null,
      logoMimeType: null,
      logoSize: null,
      logoWidth: null,
      logoHeight: null,
      updatedById: 'u-1',
    });
    expect(tx.appSettingChange.create).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledWith('old-key');
  });

  it('answers 404 when there is no logo to remove', async () => {
    const { service, tx, storage } = setup();
    tx.$queryRaw.mockResolvedValue([{ logoKey: null }]);
    await expect(service.removeLogo(caller)).rejects.toThrow(NO_LOGO);
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.removeLogo(caller)).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.remove).not.toHaveBeenCalled();
  });
});

describe('removeLogoAsPlatform', () => {
  const operator = { id: 'op', role: 'BOSS' as const, agencyId: PLATFORM_AGENCY_ID, platformAdmin: true };

  it('is 403 for anyone who is not the platform operator, before any query', async () => {
    const { service, db } = setup();
    await expect(
      service.removeLogoAsPlatform({ ...operator, platformAdmin: false }, OTHER),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.removeLogoAsPlatform({ ...operator, agencyId: AGENCY }, OTHER),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.agency.findUnique).not.toHaveBeenCalled();
  });

  it('is 404 for an unknown agency', async () => {
    const { service, db } = setup();
    db.agency.findUnique.mockResolvedValue(null);
    await expect(service.removeLogoAsPlatform(operator, OTHER)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('removes that agency logo and leaves an audit row in that agency', async () => {
    const { service, tx } = setup();
    await service.removeLogoAsPlatform(operator, OTHER);
    expect(tx.agencyBranding.update.mock.calls[0][0].where).toEqual({ agencyId: OTHER });
    expect(tx.appSettingChange.create.mock.calls[0][0].data).toEqual({
      agencyId: OTHER,
      settingKey: 'branding.logo',
      fromValue: { logo: true },
      toValue: { logo: false },
      changedById: 'op',
    });
  });
});

describe('readLogo', () => {
  it('is 404 without a row, with a half-written row, or when the file is gone', async () => {
    const { service, db, storage } = setup();
    db.agencyBranding.findUnique.mockResolvedValue(null);
    await expect(service.readLogo(caller)).rejects.toThrow(NO_LOGO);
    db.agencyBranding.findUnique.mockResolvedValue({ logoKey: 'k', logoName: null, logoMimeType: 'image/png' });
    await expect(service.readLogo(caller)).rejects.toThrow(NO_LOGO);
    db.agencyBranding.findUnique.mockResolvedValue({ logoKey: 'k', logoName: 'l.png', logoMimeType: 'image/png' });
    storage.read.mockResolvedValue(null);
    await expect(service.readLogo(caller)).rejects.toThrow(NO_LOGO);
  });

  it('streams the file with its stored name, type and size', async () => {
    const { service, db, storage } = setup();
    db.agencyBranding.findUnique.mockResolvedValue({ logoKey: 'k', logoName: 'l.png', logoMimeType: 'image/png' });
    const stream = Readable.from([Buffer.from('x')]);
    storage.read.mockResolvedValue({ stream, size: 1 });
    expect(await service.readLogo(caller)).toEqual({
      stream,
      fileName: 'l.png',
      mimeType: 'image/png',
      sizeBytes: 1,
    });
  });
});

describe('invoiceBranding', () => {
  it('is null when the agency has no branding row', async () => {
    const { service, db } = setup();
    db.agencyBranding.findUnique.mockResolvedValue(null);
    expect(await service.invoiceBranding(caller)).toBeNull();
  });

  it('is null when the row holds no logo and no text', async () => {
    const { service, db } = setup();
    db.agencyBranding.findUnique.mockResolvedValue({
      accentColor: null, tagline: null, footerNote: null, logoKey: null, logoWidth: null, logoHeight: null,
    });
    expect(await service.invoiceBranding(caller)).toBeNull();
  });

  it('reads the logo bytes into the PDF image with the stored size', async () => {
    const { service, db, storage } = setup();
    db.agencyBranding.findUnique.mockResolvedValue({
      accentColor: '#112233', tagline: 't', footerNote: 'f', logoKey: 'k', logoWidth: 8, logoHeight: 9,
    });
    storage.read.mockResolvedValue({ stream: Readable.from([Buffer.from('ab'), Buffer.from('cd')]), size: 4 });
    const out = await service.invoiceBranding(caller);
    expect(logo.pdfImageOf.mock.calls[0][0].toString()).toBe('abcd');
    expect(out).toEqual({
      logo: { data: { kind: 'jpeg' }, width: 8, height: 9 },
      accentColor: '#112233',
      tagline: 't',
      footerNote: 'f',
    });
  });

  it('leaves a missing logo file off and still prints the text', async () => {
    const { service, db, storage } = setup();
    db.agencyBranding.findUnique.mockResolvedValue({
      accentColor: null, tagline: 't', footerNote: null, logoKey: 'k', logoWidth: 8, logoHeight: 9,
    });
    storage.read.mockResolvedValue(null);
    const out = await service.invoiceBranding(caller);
    expect(out?.logo).toBeNull();
    expect(out?.tagline).toBe('t');
  });

  it('prints nothing branded when the only thing set was a logo that cannot be read', async () => {
    const { service, db, storage } = setup();
    db.agencyBranding.findUnique.mockResolvedValue({
      accentColor: null, tagline: null, footerNote: null, logoKey: 'k', logoWidth: 8, logoHeight: 9,
    });
    storage.read.mockResolvedValue({ stream: Readable.from([Buffer.from('x')]), size: 1 });
    logo.pdfImageOf.mockImplementation(() => {
      throw new Error('bad png');
    });
    expect(await service.invoiceBranding(caller)).toBeNull();
  });
});

describe('templates', () => {
  it('lists every template key with the shipped wording when the agency wrote none', async () => {
    const { service, db } = setup();
    const out = await service.templates(caller);
    expect(db.agencyNotificationTemplate.findMany.mock.calls[0][0].where).toEqual({ agencyId: AGENCY });
    expect(out.items.map((i) => i.key)).toEqual([...NOTIFICATION_TEMPLATE_KEYS]);
    expect(out.items.every((i) => i.isDefault && i.updatedAt === null)).toBe(true);
  });

  it('shows the agency own wording and its preview for a key it changed', async () => {
    const { service, db } = setup();
    const key = NOTIFICATION_TEMPLATE_KEYS[0];
    db.agencyNotificationTemplate.findMany.mockResolvedValue([
      { key, subject: 'Mine', body: 'My body', updatedAt: NOW },
    ]);
    const item = (await service.templates(caller)).items[0];
    expect(item).toMatchObject({ subject: 'Mine', body: 'My body', isDefault: false, updatedAt: NOW.toISOString() });
    expect(item.defaultSubject).toBe(NOTIFICATION_TEMPLATE_DEFAULTS[key].subject);
  });

  it('refuses a two-line subject and an unknown placeholder in the subject or body', async () => {
    const { service, db } = setup();
    const key = NOTIFICATION_TEMPLATE_KEYS[0];
    await expect(
      service.setTemplate(caller, key, { subject: 'a\nb', body: '{{nope}}' }),
    ).rejects.toMatchObject({ response: { fields: { subject: [expect.stringContaining('one line')], body: [expect.stringContaining('{{nope}}')] } } });
    await expect(
      service.setTemplate(caller, key, { subject: '{{zzz}}', body: 'ok' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.agencyNotificationTemplate.upsert).not.toHaveBeenCalled();
  });

  it('saves a valid wording for the caller agency and key', async () => {
    const { service, db } = setup();
    const key = NOTIFICATION_TEMPLATE_KEYS[0];
    db.agencyNotificationTemplate.upsert.mockResolvedValue({ key, subject: 'S', body: 'B', updatedAt: NOW });
    const out = await service.setTemplate(caller, key, { subject: 'S', body: 'B' });
    const arg = db.agencyNotificationTemplate.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ agencyId_key: { agencyId: AGENCY, key } });
    expect(arg.create).toMatchObject({ agencyId: AGENCY, key, subject: 'S', updatedById: 'u-1' });
    expect(out.isDefault).toBe(false);
  });

  it('resets by deleting only this agency row and answers the default', async () => {
    const { service, db } = setup();
    const key = NOTIFICATION_TEMPLATE_KEYS[0];
    const out = await service.resetTemplate(caller, key);
    expect(db.agencyNotificationTemplate.deleteMany).toHaveBeenCalledWith({ where: { agencyId: AGENCY, key } });
    expect(out.isDefault).toBe(true);
  });
});

describe('wording', () => {
  const key = NOTIFICATION_TEMPLATE_KEYS[0];

  it('uses the agency own text first, then the fallback, then the shipped default', async () => {
    const { service, db } = setup();
    db.agencyNotificationTemplate.findUnique.mockResolvedValue({ subject: 'Own', body: 'Own body' });
    expect(await service.wording(caller, key, { subject: 'F', body: 'F' })).toEqual({
      agencyName: 'Acme Staffing', subject: 'Own', body: 'Own body',
    });
    db.agencyNotificationTemplate.findUnique.mockResolvedValue(null);
    expect(await service.wording(caller, key, { subject: 'F', body: 'FB' })).toEqual({
      agencyName: 'Acme Staffing', subject: 'F', body: 'FB',
    });
    expect(await service.wording(caller, key)).toEqual({
      agencyName: 'Acme Staffing', ...NOTIFICATION_TEMPLATE_DEFAULTS[key],
    });
    expect(db.agencyNotificationTemplate.findUnique.mock.calls[0][0].where).toEqual({
      agencyId_key: { agencyId: AGENCY, key },
    });
  });
});
