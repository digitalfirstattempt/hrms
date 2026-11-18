import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import {
  ROLES,
  VENDOR_AGREEMENT_CHANGED,
  VENDOR_AGREEMENT_DEFAULT_VERSION,
} from '@fa/shared';
import request from 'supertest';
import { IntakeThrottle } from './../src/client-onboarding/intake-throttle.js';
import { newOnboardingToken } from './../src/client-onboarding/onboarding-token.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PDF_BYTES,
  registrationFiles,
  sendRegistration,
  type RegistrationFile,
} from './vendor-registration-fixture.js';
import {
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

function randomPhone(): string {
  return `6${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** The agreement version in force when the file starts; no spec publishes one (only a platform admin may). */
let agreementVersion = VENDOR_AGREEMENT_DEFAULT_VERSION;

const body = (
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  acceptedAgreementVersion: agreementVersion,
  vendorType: 'AGENCY',
  name: 'Deepa Staffing Link',
  city: 'Pune',
  contactName: 'Deepa',
  contactPhone: randomPhone(),
  alternatePhone: '+91 98765 43211',
  contactEmail: 'deepa@agency.test',
  registeredAddress: '12 Station Road, Pune',
  baseState: 'maharashtra',
  basePin: '411001',
  workingLocations: [
    { city: 'Pune', state: 'Maharashtra' },
    { city: 'pune', state: 'maharashtra' },
    { city: 'Bengaluru', state: 'Karnataka' },
  ],
  ...extra,
});

// T-1905 (D-1930): a shared registration link lets a vendor register itself; the row shows source SHARED_LINK and
// the new fields, while a staff add shows STAFF.
describe('Vendor registration link (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let tl: TestUser;
  let bossCookie: string;
  let managerCookie: string;
  let otherCookie: string;
  let tlCookie: string;

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, data: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(data);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const pub = (
    token: string,
    data: Record<string, unknown>,
    files?: RegistrationFile[],
  ) =>
    sendRegistration(
      http()
        .post(`/api/v1/vendor-registration/public/${token}`)
        .set('X-Requested-With', 'fetch'),
      data,
      files,
    );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: IntakeThrottle, useValue: { hit: () => {} } }],
    }));
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    tl = await createDeepa('TL', manager.id);
    [bossCookie, managerCookie, otherCookie, tlCookie] = await Promise.all(
      [boss, manager, otherManager, tl].map((u) => sessionFor(u)),
    );
    agreementVersion =
      (
        await prisma.vendorAgreementTerm.findFirst({
          orderBy: { version: 'desc' },
          select: { version: true },
        })
      )?.version ?? VENDOR_AGREEMENT_DEFAULT_VERSION;
  });

  afterAll(async () => {
    const vendors = await prisma.vendor.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    await prisma.vendorAgreementAcceptance.deleteMany({
      where: { vendorId: { in: vendors.map((v) => v.id) } },
    });
    await prisma.vendor.deleteMany({
      where: { id: { in: vendors.map((v) => v.id) } },
    });
    await prisma.vendorRegistrationLink.deleteMany({
      where: { createdById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('a vendor registers through the link: source Link, new fields stored, staff see them', async () => {
    const link = await post(managerCookie, '/vendor-registration/links', {
      label: 'Pune drive',
    }).expect(201);
    expect(link.body.token).toHaveLength(43);
    expect(link.body.state).toBe('OPEN');
    // The token is shown once: the list never has it.
    const listed = await get(
      managerCookie,
      '/vendor-registration/links',
    ).expect(200);
    expect(JSON.stringify(listed.body)).not.toContain(link.body.token);

    const info = await http()
      .get(`/api/v1/vendor-registration/public/${link.body.token}`)
      .expect(200);
    expect(Object.keys(info.body).sort()).toEqual([
      'agencyName',
      'agreement',
      'expiresAt',
    ]);
    // The form shows the agreement in force for the vendor to tick (T-1702, D-2201).
    expect(info.body.agreement.version).toBe(agreementVersion);
    expect(info.body.agreement.body.length).toBeGreaterThan(0);

    const reg = await pub(link.body.token, body()).expect(201);
    expect(reg.body.reference).toMatch(/^VEN-\d{4,}$/);
    expect(Object.keys(reg.body)).toEqual(['reference']);

    const vendors = await get(
      managerCookie,
      '/vendors?q=Deepa%20Staffing%20Link',
    ).expect(200);
    const row = vendors.body.items[0];
    expect(row).toMatchObject({
      registrationSource: 'SHARED_LINK',
      // Out of staff review until the vendor submits for approval (T-2067, D-2290).
      verificationStatus: 'NOT_SUBMITTED',
      alternatePhone: '9876543211',
      registeredAddress: '12 Station Road, Pune',
      baseState: 'Maharashtra',
      basePin: '411001',
      owner: { id: manager.id },
    });
    expect(row.workingLocations).toEqual([
      { city: 'Bengaluru', state: 'Karnataka' },
      { city: 'Pune', state: 'Maharashtra' },
    ]);
    const stored = await prisma.vendor.findUniqueOrThrow({
      where: { id: row.id },
      select: { registrationLinkId: true, agencyId: true },
    });
    // T-2089, D-2291: the link's manager hears of the registration and its KYC files, once.
    expect(
      await prisma.notification.findMany({
        where: {
          kind: 'VENDOR_REGISTERED',
          documentKey: `vendor-registered:${row.id}`,
        },
        select: { userId: true },
      }),
    ).toEqual([{ userId: manager.id }]);
    expect(stored.registrationLinkId).toBe(link.body.id);
    // The ticked agreement is locked with the vendor: version, text, method and who, with no login yet.
    const accepted = await prisma.vendorAgreementAcceptance.findMany({
      where: { vendorId: row.id },
      select: {
        version: true,
        bodySnapshot: true,
        acceptanceMethod: true,
        acceptedById: true,
        acceptedByVendorUserId: true,
        acceptedByName: true,
      },
    });
    expect(accepted).toEqual([
      {
        version: agreementVersion,
        bodySnapshot: info.body.agreement.body,
        acceptanceMethod: 'SELF_REGISTRATION',
        acceptedById: null,
        acceptedByVendorUserId: null,
        acceptedByName: 'Deepa <deepa@agency.test>',
      },
    ]);
    expect(row.agreementState).toBe('ACTIVE');
    expect(
      (await get(managerCookie, '/vendor-registration/links')).body.items[0]
        .vendorsCount,
    ).toBe(1);
  });

  it('refuses an agreement version that is not the one in force and writes no vendor', async () => {
    const link = await post(managerCookie, '/vendor-registration/links').expect(
      201,
    );
    const stale = await pub(
      link.body.token as string,
      body({
        name: 'Deepa Stale Agreement',
        acceptedAgreementVersion: agreementVersion + 1,
      }),
    ).expect(409);
    expect(stale.body.message).toBe(VENDOR_AGREEMENT_CHANGED);
    expect(
      await prisma.vendor.count({ where: { name: 'Deepa Stale Agreement' } }),
    ).toBe(0);
  });

  it('a staff-created vendor shows source Staff and takes the same optional fields', async () => {
    const res = await post(managerCookie, '/vendors', {
      name: 'Deepa Staff Added',
      city: 'Pune',
      contactName: 'Deepa',
      contactPhone: randomPhone(),
      baseState: 'Karnataka',
      basePin: '560001',
      workingLocations: [{ city: 'Mysuru', state: 'Karnataka' }],
    }).expect(201);
    expect(res.body).toMatchObject({
      registrationSource: 'STAFF',
      // Staff cannot accept for the vendor: it accepts in the portal, like a wizard add (T-1702, D-1718).
      agreementState: 'ACCEPTANCE_PENDING',
      baseState: 'Karnataka',
      basePin: '560001',
      alternatePhone: null,
      workingLocations: [{ city: 'Mysuru', state: 'Karnataka' }],
    });
    const edited = await http()
      .patch(`/api/v1/vendors/${res.body.id}`)
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .send({ workingLocations: [] })
      .expect(200);
    expect(edited.body.workingLocations).toEqual([]);
  });

  it('refuses a bad PIN, state, missing required fields and fields staff alone may set', async () => {
    const link = await post(managerCookie, '/vendor-registration/links').expect(
      201,
    );
    const t = link.body.token as string;
    for (const bad of [
      body({ acceptedAgreementVersion: undefined }),
      body({ basePin: '011001' }),
      body({ baseState: 'Atlantis' }),
      body({ contactEmail: undefined }),
      body({ registeredAddress: '  ' }),
      body({ workingLocations: [{ city: 'Pune', state: 'Nowhere' }] }),
      body({ ownerId: manager.id }),
      body({ status: 'ACTIVE' }),
      body({ payoutKind: 'FLAT' }),
    ]) {
      expect((await pub(t, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const long = await pub(t, body({ registeredAddress: 'a'.repeat(401) }));
    expect(long.status).toBe(400);
    expect(long.body.fields.registeredAddress).toEqual([
      'The address must be 400 characters or fewer.',
    ]);
  });

  it('answers one 404 for unknown, malformed, revoked and expired links', async () => {
    const link = await post(managerCookie, '/vendor-registration/links').expect(
      201,
    );
    await post(
      managerCookie,
      `/vendor-registration/links/${link.body.id}/revoke`,
    ).expect(200);
    await post(
      managerCookie,
      `/vendor-registration/links/${link.body.id}/revoke`,
    ).expect(409);
    const expired = await post(
      managerCookie,
      '/vendor-registration/links',
    ).expect(201);
    await prisma.vendorRegistrationLink.update({
      where: { id: expired.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const messages = new Set<string>();
    for (const t of [
      link.body.token,
      expired.body.token,
      newOnboardingToken(),
      'short',
    ]) {
      const a = await http().get(`/api/v1/vendor-registration/public/${t}`);
      const b = await pub(t, body());
      expect([a.status, b.status]).toEqual([404, 404]);
      messages.add(a.body.message);
      messages.add(b.body.message);
    }
    expect(messages.size).toBe(1);
  });

  it('scopes links: Manager own only, Owner all, TL none, a Manager cannot name another manager', async () => {
    const mine = await post(managerCookie, '/vendor-registration/links').expect(
      201,
    );
    const theirs = await post(otherCookie, '/vendor-registration/links').expect(
      201,
    );
    const seenByManager = (
      await get(managerCookie, '/vendor-registration/links')
    ).body.items.map((l: { id: string }) => l.id);
    expect(seenByManager).toContain(mine.body.id);
    expect(seenByManager).not.toContain(theirs.body.id);
    const seenByBoss = (
      await get(bossCookie, '/vendor-registration/links?pageSize=100')
    ).body.items.map((l: { id: string }) => l.id);
    expect(seenByBoss).toEqual(
      expect.arrayContaining([mine.body.id, theirs.body.id]),
    );
    await post(
      managerCookie,
      `/vendor-registration/links/${theirs.body.id}/revoke`,
    ).expect(404);
    await get(tlCookie, '/vendor-registration/links').expect(403);
    await post(tlCookie, '/vendor-registration/links').expect(403);
    await post(managerCookie, '/vendor-registration/links', {
      ownerId: otherManager.id,
    }).expect(403);
    // The Owner may hand the vendors to a Manager; a TL cannot be the manager.
    const handed = await post(bossCookie, '/vendor-registration/links', {
      ownerId: otherManager.id,
    }).expect(201);
    expect(handed.body.owner.id).toBe(otherManager.id);
    await post(bossCookie, '/vendor-registration/links', {
      ownerId: tl.id,
    }).expect(400);
    // The registering vendor lands with that manager.
    const reg = await pub(
      handed.body.token,
      body({ name: 'Deepa Handed Over' }),
    ).expect(201);
    expect(reg.body.reference).toBeDefined();
    const found = await get(otherCookie, '/vendors?q=Deepa%20Handed%20Over');
    expect(found.body.items[0].owner.id).toBe(otherManager.id);
  });

  // T-2065 (D-2142): the KYC files come with the registration; the set follows the vendor type.
  it('refuses a registration without the files its type needs, or with the wrong ones', async () => {
    const link = await post(managerCookie, '/vendor-registration/links').expect(
      201,
    );
    const t = link.body.token as string;
    const before = await prisma.vendor.count({
      where: { name: 'Deepa No Files' },
    });
    const none = await pub(t, body({ name: 'Deepa No Files' }), []);
    expect(none.status).toBe(400);
    expect(Object.keys(none.body.fields).sort()).toEqual(
      ['authorisedAadhaar', 'authorisedPan', 'bankProof', 'companyPan'].sort(),
    );
    const freelancer = await pub(
      t,
      body({ name: 'Deepa No Files', vendorType: 'FREELANCER' }),
      registrationFiles('FREELANCER').filter((f) => f.field !== 'pan'),
    );
    expect(freelancer.status).toBe(400);
    expect(freelancer.body.fields).toEqual({ pan: ['PAN card is needed.'] });
    // A file meant for the other type.
    const extra = await pub(
      t,
      body({ name: 'Deepa No Files', vendorType: 'FREELANCER' }),
      [
        ...registrationFiles('FREELANCER'),
        { field: 'companyPan', bytes: PDF_BYTES, name: 'c.pdf' },
      ],
    );
    expect(extra.status).toBe(400);
    expect(extra.body.fields).toEqual({
      companyPan: [
        'Company PAN card is not asked for this vendor type. Remove it and send again.',
      ],
    });
    // Not really a PDF.
    const fake = await pub(
      t,
      body({ name: 'Deepa No Files' }),
      registrationFiles('AGENCY').map((f) =>
        f.field === 'companyPan'
          ? { ...f, bytes: Buffer.from('not a pdf') }
          : f,
      ),
    );
    expect(fake.status).toBe(400);
    expect(fake.body.fields).toEqual({
      companyPan: ['The file must be a PDF, JPG or PNG.'],
    });
    // An unknown file field is refused by the upload itself.
    await pub(t, body({ name: 'Deepa No Files' }), [
      { field: 'passport', bytes: PDF_BYTES, name: 'p.pdf' },
    ]).expect(400);
    expect(
      await prisma.vendor.count({ where: { name: 'Deepa No Files' } }),
    ).toBe(before);
  });

  it('lands each file as a submitted document request staff may preview; a TL may not', async () => {
    const link = await post(managerCookie, '/vendor-registration/links').expect(
      201,
    );
    await pub(
      link.body.token,
      body({ name: 'Deepa Freelance Files', vendorType: 'FREELANCER' }),
    ).expect(201);
    const vendor = await prisma.vendor.findFirstOrThrow({
      where: { name: 'Deepa Freelance Files' },
      select: { id: true },
    });
    const list = await get(
      managerCookie,
      `/vendors/${vendor.id}/document-requests`,
    ).expect(200);
    const items = list.body.items as {
      id: string;
      kind: string;
      label: string;
      status: string;
      files: { id: string; version: number; mimeType: string }[];
    }[];
    expect(items.map((r) => r.kind).sort()).toEqual(
      ['BANK_PROOF', 'IDENTITY_PROOF', 'PAN_CARD'].sort(),
    );
    expect(items.every((r) => r.status === 'SUBMITTED')).toBe(true);
    const bank = items.find((r) => r.kind === 'BANK_PROOF');
    expect(bank?.files).toHaveLength(1);
    const file = await get(
      bossCookie,
      `/vendors/${vendor.id}/document-requests/${bank?.id}/files/${bank?.files[0]?.id}`,
    ).expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    const pan = items.find((r) => r.kind === 'PAN_CARD');
    const pdf = await get(
      managerCookie,
      `/vendors/${vendor.id}/document-requests/${pan?.id}/files/${pan?.files[0]?.id}`,
    ).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    await get(tlCookie, `/vendors/${vendor.id}/document-requests`).expect(403);
    // The history says the vendor sent them.
    const history = await get(
      managerCookie,
      `/vendors/${vendor.id}/document-requests/history`,
    ).expect(200);
    expect(
      (history.body.items as { kind: string; by: unknown }[]).filter(
        (e) => e.kind === 'SUBMITTED' && e.by === null,
      ),
    ).toHaveLength(3);
  });

  it('refuses a public write without X-Requested-With', async () => {
    const link = await post(managerCookie, '/vendor-registration/links').expect(
      201,
    );
    await http()
      .post(`/api/v1/vendor-registration/public/${link.body.token}`)
      .send(body())
      .expect(403);
  });
});
