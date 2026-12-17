import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import {
  assertIdentityFitsType,
  vendorEnteredIdentity,
} from '../vendors/vendor-identity.service.js';
import { notifyVendorOnboarding } from '../vendors/vendor-onboarding-notices.js';
import { endRegistrationDraft } from './registration-drafts.js';
import {
  createRegistrationRequests,
  removeStored,
  storeRegistrationDocuments,
} from './registration-documents.js';
import { VendorRegistrationPublicService } from './vendor-registration-public.service.js';

vi.mock('./registration-documents.js', () => ({
  storeRegistrationDocuments: vi.fn(),
  createRegistrationRequests: vi.fn(),
  removeStored: vi.fn(),
}));
vi.mock('./registration-drafts.js', () => ({
  endRegistrationDraft: vi.fn(),
}));
vi.mock('../vendors/vendor-onboarding-notices.js', () => ({
  notifyVendorOnboarding: vi.fn(),
}));
vi.mock('../vendors/vendor-identity.service.js', async (original) => ({
  ...(await original<object>()),
  assertIdentityFitsType: vi.fn(),
}));

const AGENCY = '00000000-0000-4000-8000-000000000001';
const token = newOnboardingToken();
const now = new Date('2026-12-06T10:00:00Z');
const tx = { tag: 'tx' };

const link = {
  id: 'link-1',
  agencyId: AGENCY,
  ownerId: 'owner-1',
  createdById: 'issuer-1',
  expiresAt: new Date('2026-12-20T00:00:00Z'),
  agency: { name: 'Acme Staffing' },
};

function setup() {
  const prisma = {
    vendorRegistrationLink: { findFirst: vi.fn() },
    agency: { findFirst: vi.fn() },
  };
  const vendors = {
    registerThroughLink: vi.fn(),
    registerPublicly: vi.fn(),
  };
  const settings = { get: vi.fn() };
  const storage = { remove: vi.fn() };
  const limits = { tag: 'limits' };
  const terms = {
    current: vi.fn().mockResolvedValue({ version: 3 }),
    currentPdf: vi.fn().mockResolvedValue({ tag: 'pdf' }),
    acceptAtRegistration: vi.fn().mockResolvedValue(undefined),
  };
  const identity = { registerInTransaction: vi.fn() };
  const service = new VendorRegistrationPublicService(
    prisma as never,
    vendors as never,
    settings as never,
    storage as never,
    limits as never,
    terms as never,
    identity as never,
  );
  return {
    service,
    prisma,
    vendors,
    settings,
    storage,
    limits,
    terms,
    identity,
  };
}

const dto = (extra: object = {}) =>
  ({
    name: 'Deepa Staffing',
    contactName: 'Deepa',
    contactEmail: 'deepa@example.test',
    acceptedAgreementVersion: 3,
    ...extra,
  }) as never;

beforeEach(() => {
  vi.mocked(storeRegistrationDocuments).mockReset().mockResolvedValue([]);
  vi.mocked(createRegistrationRequests).mockReset().mockResolvedValue();
  vi.mocked(removeStored).mockReset().mockResolvedValue();
  vi.mocked(endRegistrationDraft).mockReset().mockResolvedValue();
  vi.mocked(notifyVendorOnboarding).mockReset().mockResolvedValue(undefined);
  vi.mocked(assertIdentityFitsType).mockReset();
});

describe('VendorRegistrationPublicService.open', () => {
  it('finds an unrevoked, unexpired link of an active agency by its token hash', async () => {
    const { service, prisma } = setup();
    prisma.vendorRegistrationLink.findFirst.mockResolvedValue(link);
    await expect(service.open(token, now)).resolves.toBe(link);
    expect(prisma.vendorRegistrationLink.findFirst).toHaveBeenCalledWith({
      where: {
        tokenHash: hashOnboardingToken(token),
        revokedAt: null,
        expiresAt: { gt: now },
        agency: { archivedAt: null },
      },
      select: {
        id: true,
        agencyId: true,
        ownerId: true,
        createdById: true,
        expiresAt: true,
        agency: { select: { name: true } },
      },
    });
  });

  it('closes a link at its expiry instant (strict greater-than)', async () => {
    const { service, prisma } = setup();
    prisma.vendorRegistrationLink.findFirst.mockResolvedValue(null);
    await expect(service.open(token, link.expiresAt)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const where =
      prisma.vendorRegistrationLink.findFirst.mock.calls[0][0].where;
    expect(where.expiresAt).toEqual({ gt: link.expiresAt });
  });

  it('gives the one 404 sentence for an unknown, revoked, expired or archived-agency link', async () => {
    const { service, prisma } = setup();
    prisma.vendorRegistrationLink.findFirst.mockResolvedValue(null);
    await expect(service.open(token, now)).rejects.toThrow(LINK_NOT_AVAILABLE);
  });
});

describe('VendorRegistrationPublicService.link and agency', () => {
  it('link returns the agency name, ISO expiry and the current agreement', async () => {
    const { service, prisma, terms } = setup();
    prisma.vendorRegistrationLink.findFirst.mockResolvedValue(link);
    await expect(service.link(token, now)).resolves.toEqual({
      agencyName: 'Acme Staffing',
      expiresAt: '2026-12-20T00:00:00.000Z',
      agreement: { version: 3 },
    });
    expect(terms.current).toHaveBeenCalledTimes(1);
  });

  it('link gives the 404 and reads no agreement for a closed link', async () => {
    const { service, prisma, terms } = setup();
    prisma.vendorRegistrationLink.findFirst.mockResolvedValue(null);
    await expect(service.link(token, now)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(terms.current).not.toHaveBeenCalled();
  });

  it('agency returns the name and the agreement only', async () => {
    const { service, prisma, settings } = setup();
    prisma.agency.findFirst.mockResolvedValue({
      id: AGENCY,
      name: 'Acme Staffing',
      users: [{ id: 'owner-1' }],
    });
    settings.get.mockResolvedValue(true);
    const result = await service.agency(token);
    expect(result).toEqual({
      agencyName: 'Acme Staffing',
      agreement: { version: 3 },
    });
    expect(Object.keys(result).sort()).toEqual(['agencyName', 'agreement']);
  });
});

describe('VendorRegistrationPublicService.openAgency', () => {
  const agencyRow = {
    id: AGENCY,
    name: 'Acme Staffing',
    users: [{ id: 'owner-1' }],
  };

  it('returns the oldest active Owner as the actor, with the agency', async () => {
    const { service, prisma, settings } = setup();
    prisma.agency.findFirst.mockResolvedValue(agencyRow);
    settings.get.mockResolvedValue(true);
    await expect(service.openAgency(token)).resolves.toEqual({
      agencyId: AGENCY,
      agencyName: 'Acme Staffing',
      ownerId: 'owner-1',
    });
    expect(prisma.agency.findFirst).toHaveBeenCalledWith({
      where: {
        vendorRegistrationTokenHash: hashOnboardingToken(token),
        archivedAt: null,
      },
      select: {
        id: true,
        name: true,
        users: {
          where: { role: 'BOSS', archivedAt: null },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    expect(settings.get).toHaveBeenCalledWith(
      'vendors.publicRegistration',
      AGENCY,
    );
  });

  it.each([
    ['an unknown token or archived agency', null, true],
    ['no active Owner', { ...agencyRow, users: [] }, true],
    ['a page the Owner turned off', agencyRow, false],
    ['a setting that was never written', agencyRow, null],
  ])('gives the one 404 for %s', async (_, row, setting) => {
    const { service, prisma, settings } = setup();
    prisma.agency.findFirst.mockResolvedValue(row);
    settings.get.mockResolvedValue(setting);
    await expect(service.openAgency(token)).rejects.toThrow(LINK_NOT_AVAILABLE);
  });

  it('does not read the setting when there is no agency', async () => {
    const { service, prisma, settings } = setup();
    prisma.agency.findFirst.mockResolvedValue(null);
    await expect(service.openAgency(token)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(settings.get).not.toHaveBeenCalled();
  });
});

describe('VendorRegistrationPublicService.agreementPdf', () => {
  it('opens the link for kind link, and only that', async () => {
    const { service, prisma } = setup();
    prisma.vendorRegistrationLink.findFirst.mockResolvedValue(link);
    await expect(service.agreementPdf('link', token)).resolves.toEqual({
      tag: 'pdf',
    });
    expect(prisma.vendorRegistrationLink.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.agency.findFirst).not.toHaveBeenCalled();
  });

  it('opens the page for kind agency, and only that', async () => {
    const { service, prisma, settings } = setup();
    prisma.agency.findFirst.mockResolvedValue({
      id: AGENCY,
      name: 'A',
      users: [{ id: 'owner-1' }],
    });
    settings.get.mockResolvedValue(true);
    await service.agreementPdf('agency', token);
    expect(prisma.agency.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.vendorRegistrationLink.findFirst).not.toHaveBeenCalled();
  });

  it('serves no PDF for a closed link', async () => {
    const { service, prisma, terms } = setup();
    prisma.vendorRegistrationLink.findFirst.mockResolvedValue(null);
    await expect(service.agreementPdf('link', token)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(terms.currentPdf).not.toHaveBeenCalled();
  });
});

describe('VendorRegistrationPublicService.register (shared link)', () => {
  function withLink() {
    const s = setup();
    s.prisma.vendorRegistrationLink.findFirst.mockResolvedValue(link);
    s.vendors.registerThroughLink.mockImplementation(
      async (
        _link: unknown,
        _vendor: unknown,
        inTransaction: (t: unknown, id: string) => Promise<void>,
      ) => {
        await inTransaction(tx, 'vendor-1');
        return { code: 7 };
      },
    );
    return s;
  }

  it('strips the resume token, uses the link issuer as actor and ends the draft', async () => {
    const s = withLink();
    const files = { pan: [] };
    const resumeToken = newOnboardingToken();
    const result = await s.service.register(
      token,
      dto({ resumeToken, vendorType: 'AGENCY' }),
      files,
      now,
    );
    expect(result).toEqual({ reference: 'VEN-0007' });
    const [passedLink, vendor] = s.vendors.registerThroughLink.mock.calls[0];
    expect(passedLink).toBe(link);
    expect(vendor).not.toHaveProperty('resumeToken');
    expect(vendor).not.toHaveProperty('acceptedAgreementVersion');
    expect(vendor).toMatchObject({ name: 'Deepa Staffing' });
    expect(storeRegistrationDocuments).toHaveBeenCalledWith(
      s.storage,
      'AGENCY',
      files,
    );
    expect(createRegistrationRequests).toHaveBeenCalledWith(
      tx,
      s.limits,
      { vendorId: 'vendor-1', agencyId: AGENCY, actorId: 'issuer-1' },
      [],
    );
    expect(s.identity.registerInTransaction).toHaveBeenCalledWith(
      tx,
      { id: 'vendor-1', agencyId: AGENCY, vendorType: 'AGENCY' },
      {},
      'issuer-1',
    );
    expect(endRegistrationDraft).toHaveBeenCalledWith(
      tx,
      { registrationLinkId: 'link-1' },
      resumeToken,
      'vendor-1',
      now,
    );
  });

  it('locks the agreement the vendor ticked with the vendor and a name and email label', async () => {
    const s = withLink();
    await s.service.register(token, dto(), undefined, now);
    expect(s.terms.acceptAtRegistration).toHaveBeenCalledWith(
      tx,
      'vendor-1',
      3,
      'Deepa <deepa@example.test>',
    );
  });

  it('defaults the vendor type to AGENCY when the form names none, and uses the named one otherwise', async () => {
    const s = withLink();
    await s.service.register(token, dto(), undefined, now);
    expect(assertIdentityFitsType).toHaveBeenLastCalledWith('AGENCY', {});
    expect(storeRegistrationDocuments).toHaveBeenLastCalledWith(
      s.storage,
      'AGENCY',
      undefined,
    );
    await s.service.register(
      token,
      dto({ vendorType: 'FREELANCER' }),
      undefined,
      now,
    );
    expect(assertIdentityFitsType).toHaveBeenLastCalledWith('FREELANCER', {});
    expect(storeRegistrationDocuments).toHaveBeenLastCalledWith(
      s.storage,
      'FREELANCER',
      undefined,
    );
  });

  it('keeps the identity numbers out of the vendor columns and passes them to the identity service', async () => {
    const s = withLink();
    await s.service.register(
      token,
      dto({ vendorType: 'FREELANCER', pan: 'ABCDE1234F', ifsc: 'HDFC0000001' }),
      undefined,
      now,
    );
    const vendor = s.vendors.registerThroughLink.mock.calls[0][1];
    expect(vendor).not.toHaveProperty('pan');
    expect(vendor).not.toHaveProperty('ifsc');
    expect(s.identity.registerInTransaction).toHaveBeenCalledWith(
      tx,
      expect.anything(),
      vendorEnteredIdentity({ pan: 'ABCDE1234F', ifsc: 'HDFC0000001' }),
      'issuer-1',
    );
  });

  it('refuses an identity that does not fit the type before any file is stored', async () => {
    const s = withLink();
    vi.mocked(assertIdentityFitsType).mockImplementation(() => {
      throw new Error('does not fit');
    });
    await expect(
      s.service.register(token, dto(), undefined, now),
    ).rejects.toThrow('does not fit');
    expect(storeRegistrationDocuments).not.toHaveBeenCalled();
    expect(s.vendors.registerThroughLink).not.toHaveBeenCalled();
    expect(removeStored).not.toHaveBeenCalled();
  });

  it('a duplicate vendor email is the 409 and the stored files are removed', async () => {
    const s = withLink();
    const stored = [{ key: 'k1' }] as never;
    vi.mocked(storeRegistrationDocuments).mockResolvedValue(stored);
    const taken = new ConflictException(
      'A vendor with this email is already registered.',
    );
    s.vendors.registerThroughLink.mockRejectedValue(taken);
    await expect(s.service.register(token, dto(), undefined, now)).rejects.toBe(
      taken,
    );
    expect(removeStored).toHaveBeenCalledWith(expect.anything(), stored);
  });

  it('notifies staff only when files were stored', async () => {
    const s = withLink();
    await s.service.register(token, dto(), undefined, now);
    expect(notifyVendorOnboarding).not.toHaveBeenCalled();

    const stored = [{ key: 'k1' }, { key: 'k2' }] as never;
    vi.mocked(storeRegistrationDocuments).mockResolvedValue(stored);
    await s.service.register(token, dto(), undefined, now);
    expect(notifyVendorOnboarding).toHaveBeenCalledTimes(1);
    expect(notifyVendorOnboarding).toHaveBeenCalledWith(
      tx,
      'vendor-1',
      'REGISTERED',
    );
  });

  it.each([
    [7, 'VEN-0007'],
    [12, 'VEN-0012'],
    [12345, 'VEN-12345'],
  ])('writes the reference for code %i as %s', async (code, reference) => {
    const s = setup();
    s.prisma.vendorRegistrationLink.findFirst.mockResolvedValue(link);
    s.vendors.registerThroughLink.mockResolvedValue({ code });
    await expect(
      s.service.register(token, dto(), undefined, now),
    ).resolves.toEqual({ reference });
  });

  it('removes the stored files and rethrows the original error when the write fails', async () => {
    const s = setup();
    s.prisma.vendorRegistrationLink.findFirst.mockResolvedValue(link);
    const stored = [{ key: 'k1' }] as never;
    vi.mocked(storeRegistrationDocuments).mockResolvedValue(stored);
    const failure = new Error('write failed');
    s.vendors.registerThroughLink.mockRejectedValue(failure);
    await expect(s.service.register(token, dto(), undefined, now)).rejects.toBe(
      failure,
    );
    expect(removeStored).toHaveBeenCalledWith(s.storage, stored);
  });

  it('gives the 404 of a closed link before checking or storing anything', async () => {
    const s = setup();
    s.prisma.vendorRegistrationLink.findFirst.mockResolvedValue(null);
    await expect(
      s.service.register(token, dto(), undefined, now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(assertIdentityFitsType).not.toHaveBeenCalled();
    expect(storeRegistrationDocuments).not.toHaveBeenCalled();
  });
});

describe('VendorRegistrationPublicService.registerPublicly (agency page)', () => {
  it('uses the page Owner as actor and ends the draft saved on this page', async () => {
    const s = setup();
    s.prisma.agency.findFirst.mockResolvedValue({
      id: AGENCY,
      name: 'Acme Staffing',
      users: [{ id: 'owner-1' }],
    });
    s.settings.get.mockResolvedValue(true);
    s.vendors.registerPublicly.mockImplementation(
      async (
        _agency: unknown,
        _vendor: unknown,
        inTransaction: (t: unknown, id: string) => Promise<void>,
      ) => {
        await inTransaction(tx, 'vendor-9');
        return { code: 42 };
      },
    );
    const resumeToken = newOnboardingToken();
    await expect(
      s.service.registerPublicly(token, dto({ resumeToken }), undefined, now),
    ).resolves.toEqual({ reference: 'VEN-0042' });
    expect(s.vendors.registerPublicly.mock.calls[0][0]).toEqual({
      agencyId: AGENCY,
      agencyName: 'Acme Staffing',
      ownerId: 'owner-1',
    });
    expect(s.vendors.registerPublicly.mock.calls[0][1]).not.toHaveProperty(
      'resumeToken',
    );
    expect(createRegistrationRequests).toHaveBeenCalledWith(
      tx,
      s.limits,
      { vendorId: 'vendor-9', agencyId: AGENCY, actorId: 'owner-1' },
      [],
    );
    expect(endRegistrationDraft).toHaveBeenCalledWith(
      tx,
      { publicPageAgencyId: AGENCY },
      resumeToken,
      'vendor-9',
      now,
    );
  });

  it('gives the 404 of a closed page and writes nothing', async () => {
    const s = setup();
    s.prisma.agency.findFirst.mockResolvedValue(null);
    await expect(
      s.service.registerPublicly(token, dto(), undefined, now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.vendors.registerPublicly).not.toHaveBeenCalled();
    expect(storeRegistrationDocuments).not.toHaveBeenCalled();
  });

  it('removes the stored files when the write fails', async () => {
    const s = setup();
    s.prisma.agency.findFirst.mockResolvedValue({
      id: AGENCY,
      name: 'A',
      users: [{ id: 'owner-1' }],
    });
    s.settings.get.mockResolvedValue(true);
    const stored = [{ key: 'k1' }] as never;
    vi.mocked(storeRegistrationDocuments).mockResolvedValue(stored);
    s.vendors.registerPublicly.mockRejectedValue(new Error('conflict'));
    await expect(
      s.service.registerPublicly(token, dto(), undefined, now),
    ).rejects.toThrow('conflict');
    expect(removeStored).toHaveBeenCalledWith(s.storage, stored);
  });
});

describe('VendorRegistrationPublicService closed page edge cases (T-2049)', () => {
  const agencyRow = {
    id: AGENCY,
    name: 'Acme Staffing',
    users: [{ id: 'owner-1' }],
  };

  it('gives the 404 for an agency with no active Owner without reading the setting', async () => {
    const { service, prisma, settings } = setup();
    prisma.agency.findFirst.mockResolvedValue({ ...agencyRow, users: [] });
    await expect(service.openAgency(token)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(settings.get).not.toHaveBeenCalled();
  });

  it('returns no Owner id when the page is turned off', async () => {
    const { service, prisma, settings } = setup();
    prisma.agency.findFirst.mockResolvedValue(agencyRow);
    settings.get.mockResolvedValue(false);
    const error = await service.openAgency(token).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect(JSON.stringify(error)).not.toContain('owner-1');
    expect(settings.get).toHaveBeenCalledWith(
      'vendors.publicRegistration',
      AGENCY,
    );
  });

  it('agency gives the 404 and reads no agreement for a closed page', async () => {
    const { service, prisma, terms } = setup();
    prisma.agency.findFirst.mockResolvedValue(null);
    await expect(service.agency(token)).rejects.toThrow(LINK_NOT_AVAILABLE);
    expect(terms.current).not.toHaveBeenCalled();
  });

  it('agreementPdf for kind agency serves no PDF for a closed page and never asks about a link', async () => {
    const { service, prisma, settings, terms } = setup();
    prisma.agency.findFirst.mockResolvedValue(agencyRow);
    settings.get.mockResolvedValue(false);
    await expect(service.agreementPdf('agency', token)).rejects.toThrow(
      LINK_NOT_AVAILABLE,
    );
    expect(terms.currentPdf).not.toHaveBeenCalled();
    expect(prisma.vendorRegistrationLink.findFirst).not.toHaveBeenCalled();
  });

  it('registerPublicly with a closed page checks no identity and stores no file', async () => {
    const { service, prisma } = setup();
    prisma.agency.findFirst.mockResolvedValue(null);
    await expect(
      service.registerPublicly(token, dto(), undefined, now),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(assertIdentityFitsType).not.toHaveBeenCalled();
    expect(storeRegistrationDocuments).not.toHaveBeenCalled();
  });
});
