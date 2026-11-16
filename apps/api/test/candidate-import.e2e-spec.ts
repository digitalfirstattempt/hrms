import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { CANDIDATE_IMPORT_MAX_BYTES, ROLES } from '@fa/shared';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { reportXlsx } from './../src/reports/report-xlsx.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const PHONE_TAKEN = 'A candidate with this phone number already exists.';
const EMAIL_TAKEN = 'A candidate with this email already exists.';
const MAPPING = JSON.stringify({
  name: 'Full Name',
  phone: 'Mobile',
  email: 'Email',
  experienceMonths: 'Experience',
  currentCtc: 'CTC',
  consent: 'Consent',
});

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

type Result = {
  validateOnly: boolean;
  total: number;
  imported: number;
  valid: number;
  consentRecorded: number;
  submitted: number;
  rejected: {
    row: number;
    name: string;
    phone: string;
    reason: string;
    code: string;
    cells: string[];
  }[];
};

// T-840 (F-107, D-288 to D-290): bulk candidate import with field mapping, validation and an error list.
describe('Candidate import (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const phones: string[] = [];
  const vendorIds: string[] = [];
  const fieldIds: string[] = [];

  const phone = () => {
    const value = randomPhone();
    phones.push(value);
    return value;
  };

  function post(
    path: string,
    cookie: string,
    content: Buffer | string | null,
    fields: Record<string, string> = {},
    filename = 'candidates.csv',
  ) {
    let req = request(app.getHttpServer())
      .post(`/api/v1/candidates/import${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch');
    for (const [key, value] of Object.entries(fields))
      req = req.field(key, value);
    if (content !== null)
      req = req.attach('file', Buffer.from(content), filename);
    return req;
  }

  const run = (
    cookie: string,
    csv: string,
    fields: Record<string, string> = {},
  ) =>
    post('', cookie, csv, {
      mapping: MAPPING,
      consentSource: 'WRITTEN',
      ...fields,
    });

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const other = await createDeepa('RECRUITER', tl.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    return {
      rec,
      recCookie: await sessionFor(rec),
      otherCookie: await sessionFor(other),
      tlCookie: await sessionFor(tl),
      accountsCookie: await sessionFor(accounts),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { OR: [{ phone: { in: phones } }, { ownerId: { in: userIds } }] },
      select: { id: true },
    });
    const ids = candidates.map((c) => c.id);
    await prisma.candidateConsentEvent.deleteMany({
      where: { candidateId: { in: ids } },
    });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: { candidateId: { in: ids } } },
    });
    await prisma.submission.deleteMany({ where: { candidateId: { in: ids } } });
    await prisma.candidate.deleteMany({ where: { id: { in: ids } } });
    await prisma.requirementAssignment.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.candidateField.deleteMany({ where: { id: { in: fieldIds } } });
    // Lowest rung first: reportsToId restricts deletes.
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('previews a CSV: headers, sample rows, row count and a suggested mapping', async () => {
    const { recCookie } = await org();
    const res = await post(
      '/preview',
      recCookie,
      [
        'Full Name,Mobile No.,E-mail,Skills',
        `Deepa,${phone()},d@example.test,x`,
        'Asha,2,,',
        'Meera,3,,',
        'Zoya,4,,',
        'Lata,5,,',
      ].join('\n'),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      format: 'CSV',
      headers: ['Full Name', 'Mobile No.', 'E-mail', 'Skills'],
      rowCount: 5,
      suggestedMapping: {
        name: 'Full Name',
        phone: 'Mobile No.',
        email: 'E-mail',
      },
    });
    expect((res.body as { sample: string[][] }).sample).toHaveLength(3);
  });

  it('adds good rows owned by the caller, normalises them, records consent, and lists the rest with their cells', async () => {
    const { rec, recCookie } = await org();
    const [a, b, taken, emailTaken] = [phone(), phone(), phone(), phone()];
    const takenEmail = `taken-${randomInt(1e9)}@example.test`;
    await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: taken,
        ownerId: rec.id,
      },
    });
    await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: phone(),
        email: takenEmail,
        ownerId: rec.id,
      },
    });
    const res = await run(
      recCookie,
      [
        'Full Name,Mobile,Email,Experience,CTC,Consent,Extra',
        `Deepa,+91 ${a.slice(0, 5)} ${a.slice(5)},Deepa.${a}@Example.TEST,30,"4,50,000",yes,ignored`,
        `Asha,${b},,,,no,`,
        `Deepa,${taken},,,,,`,
        `Deepa,${emailTaken},${takenEmail},,,,`,
        `Deepa,${a},,,,,`,
        `Deepa,12345,,,,,`,
        `,${phone()},,,,,`,
        `Deepa,${phone()},,2.5,,,`,
      ].join('\r\n'),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Result;
    expect(body).toMatchObject({
      validateOnly: false,
      total: 8,
      imported: 2,
      valid: 2,
      consentRecorded: 1,
    });
    expect(body.rejected.map((r) => [r.row, r.code])).toEqual([
      [4, 'PHONE_TAKEN'],
      [5, 'EMAIL_TAKEN'],
      [6, 'DUPLICATE_IN_FILE'],
      [7, 'INVALID_PHONE'],
      [8, 'INVALID'],
      [9, 'INVALID'],
    ]);
    expect(body.rejected[0]).toMatchObject({
      reason: PHONE_TAKEN,
      name: 'Deepa',
      phone: taken,
    });
    expect(body.rejected[0].cells).toEqual([
      'Deepa',
      taken,
      '',
      '',
      '',
      '',
      '',
    ]);
    expect(body.rejected[1].reason).toBe(EMAIL_TAKEN);
    expect(body.rejected[2].reason).toBe(
      `This phone number is already on row 2 of this file.`,
    );
    expect(body.rejected[5].reason).toBe(
      'Enter the experience in whole months.',
    );

    const first = await prisma.candidate.findUniqueOrThrow({
      where: { agencyId_phone: { agencyId: BOOTSTRAP_AGENCY_ID, phone: a } },
    });
    expect(first).toMatchObject({
      name: 'Deepa',
      ownerId: rec.id,
      email: `deepa.${a}@example.test`,
      experienceMonths: 30,
      currentCtcPaise: 45_000_000,
    });
    const events = await prisma.candidateConsentEvent.findMany({
      where: { candidateId: first.id },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      purpose: 'PROCESSING',
      status: 'GRANTED',
      source: 'WRITTEN',
      recordedById: rec.id,
    });
    const second = await prisma.candidate.findUniqueOrThrow({
      where: { agencyId_phone: { agencyId: BOOTSTRAP_AGENCY_ID, phone: b } },
    });
    expect(
      await prisma.candidateConsentEvent.count({
        where: { candidateId: second.id },
      }),
    ).toBe(0);
  });

  it('checks without writing when validateOnly is true, including duplicates already in the database', async () => {
    const { rec, recCookie } = await org();
    const [fresh, taken] = [phone(), phone()];
    await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: taken,
        ownerId: rec.id,
      },
    });
    const res = await run(
      recCookie,
      [
        'Full Name,Mobile,Email,Experience,CTC,Consent',
        `Deepa,${fresh},,,,yes`,
        `Deepa,${taken},,,,`,
      ].join('\n'),
      { validateOnly: 'true' },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      validateOnly: true,
      total: 2,
      imported: 0,
      valid: 1,
      consentRecorded: 0,
    });
    expect((res.body as Result).rejected.map((r) => r.code)).toEqual([
      'PHONE_TAKEN',
    ]);
    expect(await prisma.candidate.count({ where: { phone: fresh } })).toBe(0);
  });

  it('reads an Excel file, numeric phone cells included', async () => {
    const { rec, recCookie } = await org();
    const mobile = phone();
    const text = (label: string) => ({
      key: label,
      label,
      format: 'TEXT' as const,
    });
    const xlsx = reportXlsx(
      'Candidates',
      ['Full Name', 'Mobile', 'Email', 'Experience', 'CTC', 'Consent'].map(
        text,
      ),
      [['Deepa & Co', Number(mobile), null, 12, null, null]],
    );
    const res = await post(
      '',
      recCookie,
      xlsx,
      { mapping: MAPPING, consentSource: 'EMAIL' },
      'candidates.xlsx',
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ imported: 1, rejected: [] });
    expect(
      await prisma.candidate.findUniqueOrThrow({
        where: {
          agencyId_phone: { agencyId: BOOTSTRAP_AGENCY_ID, phone: mobile },
        },
      }),
    ).toMatchObject({
      name: 'Deepa & Co',
      ownerId: rec.id,
      experienceMonths: 12,
    });
    const preview = await post(
      '/preview',
      recCookie,
      xlsx,
      {},
      'candidates.xlsx',
    );
    expect(preview.body).toMatchObject({ format: 'XLSX', rowCount: 1 });
  });

  it("keeps data scope: an imported candidate is the importer's own, another recruiter gets 404", async () => {
    const { recCookie, otherCookie, tlCookie } = await org();
    const mobile = phone();
    const res = await run(
      recCookie,
      `Full Name,Mobile,Email,Experience,CTC,Consent\nDeepa,${mobile},,,,`,
    );
    expect(res.status).toBe(200);
    const row = await prisma.candidate.findUniqueOrThrow({
      where: {
        agencyId_phone: { agencyId: BOOTSTRAP_AGENCY_ID, phone: mobile },
      },
    });
    const read = (cookie: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/candidates/${row.id}`)
        .set('Cookie', cookie);
    expect((await read(recCookie)).status).toBe(200);
    expect((await read(tlCookie)).status).toBe(200);
    expect((await read(otherCookie)).status).toBe(404);
  });

  it('is 403 for Accounts on both routes', async () => {
    const { accountsCookie } = await org();
    expect((await post('/preview', accountsCookie, 'name\nDeepa')).status).toBe(
      403,
    );
    expect((await run(accountsCookie, 'name\nDeepa')).status).toBe(403);
  });

  it('refuses a bad file or mapping with a sentence (400) and writes nothing', async () => {
    const { recCookie } = await org();
    const unique = phone();
    const csv = `Full Name,Mobile,Email,Experience,CTC,Consent\nDeepa,${unique},,,,`;
    const cases: [
      string,
      Promise<{ status: number; body: { message: unknown } }>,
    ][] = [
      ['no file', post('', recCookie, null, { mapping: MAPPING })],
      ['no mapping', post('', recCookie, csv)],
      ['bad json', run(recCookie, csv, { mapping: '{nope' })],
      ['unknown field', run(recCookie, csv, { mapping: '{"salary":"CTC"}' })],
      [
        'unknown column',
        run(recCookie, csv, { mapping: '{"name":"Nope","phone":"Mobile"}' }),
      ],
      [
        'phone not chosen',
        run(recCookie, csv, { mapping: '{"name":"Full Name"}' }),
      ],
      [
        'one column twice',
        run(recCookie, csv, {
          mapping: '{"name":"Full Name","phone":"Full Name"}',
        }),
      ],
      [
        'consent without source',
        post('', recCookie, csv, { mapping: MAPPING }),
      ],
      [
        'validateOnly not true or false',
        run(recCookie, csv, { validateOnly: '1' }),
      ],
      ['empty file', run(recCookie, '')],
      [
        'binary file',
        post('', recCookie, Buffer.from([0x61, 0, 0x62]), { mapping: MAPPING }),
      ],
      ['too large', run(recCookie, 'x'.repeat(CANDIDATE_IMPORT_MAX_BYTES + 1))],
    ];
    for (const [name, pending] of cases) {
      const res = await pending;
      expect(res.status, name).toBe(400);
    }
    expect(await prisma.candidate.count({ where: { phone: unique } })).toBe(0);
  });

  /** An Owner, a Manager with a vendor, an open requirement on the Manager's client and a recruiter assigned to it. */
  async function placement() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)} Textiles`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: `Telecaller ${randomUUID().slice(0, 8)}`,
        createdById: manager.id,
        assignments: { create: { userId: rec.id, assignedById: manager.id } },
      },
      select: { id: true },
    });
    const vendor = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)} Staffing`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: phone(),
        ownerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    vendorIds.push(vendor.id);
    return {
      requirement,
      vendor,
      rec,
      managerCookie: await sessionFor(manager),
      recCookie: await sessionFor(rec),
      bossCookie: await sessionFor(boss),
    };
  }

  // T-985 (D-944): a vendor and a requirement for the whole file.
  it('sets the vendor on every row and puts each added candidate forward for the requirement', async () => {
    const { requirement, vendor, managerCookie } = await placement();
    const [a, b, dup] = [phone(), phone(), phone()];
    await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: dup,
        ownerId: (
          await prisma.user.findFirstOrThrow({ where: { id: { in: userIds } } })
        ).id,
      },
    });
    const csv = `Full Name,Mobile,Email,Experience,CTC,Consent\nDeepa,${a},,,,\nDeepa,${b},,,,\nDeepa,${dup},,,,`;
    const res = await run(managerCookie, csv, {
      vendorId: vendor.id,
      vendorConsent: 'true',
      requirementId: requirement.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Result;
    expect(body.imported).toBe(2);
    expect(body.submitted).toBe(2);
    expect(body.rejected.map((r) => r.code)).toEqual(['PHONE_TAKEN']);
    const rows = await prisma.candidate.findMany({
      where: { phone: { in: [a, b] } },
      include: { submissions: true },
    });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.vendorId).toBe(vendor.id);
      expect(row.vendorConsentAt).not.toBeNull();
      expect(row.submissions).toHaveLength(1);
      expect(row.submissions[0].requirementId).toBe(requirement.id);
      expect(row.submissions[0].stage).toBe('INTERESTED');
    }
  });

  // T-1917 (D-2010): the vendor's recruiter at import time is credited on every imported row.
  it('credits the recruiter the vendor is mapped to on each imported candidate', async () => {
    const { vendor, rec, managerCookie } = await placement();
    await prisma.vendor.update({
      where: { id: vendor.id },
      data: { recruiterId: rec.id },
    });
    const [a, none] = [phone(), phone()];
    const csv = (n: string) =>
      `Full Name,Mobile,Email,Experience,CTC,Consent\nDeepa,${n},,,,`;
    const res = await run(managerCookie, csv(a), {
      vendorId: vendor.id,
      vendorConsent: 'true',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await prisma.candidate.findFirstOrThrow({
      where: { phone: a },
    });
    expect(row.vendorRecruiterId).toBe(rec.id);
    // Re-mapping afterwards never rewrites it; an unmapped vendor credits no one.
    await prisma.vendor.update({
      where: { id: vendor.id },
      data: { recruiterId: null },
    });
    await run(managerCookie, csv(none), {
      vendorId: vendor.id,
      vendorConsent: 'true',
    });
    expect(
      (await prisma.candidate.findFirstOrThrow({ where: { phone: a } }))
        .vendorRecruiterId,
    ).toBe(rec.id);
    expect(
      (await prisma.candidate.findFirstOrThrow({ where: { phone: none } }))
        .vendorRecruiterId,
    ).toBeNull();
  });

  it('puts rows forward without a vendor, and a dry run writes nothing', async () => {
    const { requirement, recCookie } = await placement();
    const mobile = phone();
    const csv = `Full Name,Mobile,Email,Experience,CTC,Consent\nDeepa,${mobile},,,,`;
    const check = await run(recCookie, csv, {
      requirementId: requirement.id,
      validateOnly: 'true',
    });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect((check.body as Result).valid).toBe(1);
    expect(await prisma.candidate.count({ where: { phone: mobile } })).toBe(0);
    const res = await run(recCookie, csv, { requirementId: requirement.id });
    expect((res.body as Result).submitted).toBe(1);
    const row = await prisma.candidate.findFirstOrThrow({
      where: { phone: mobile },
      include: { submissions: true },
    });
    expect(row.vendorId).toBeNull();
    expect(row.submissions[0].ownerId).toBe(row.ownerId);
  });

  it('refuses a bad vendor or requirement before any row is read, and a refused row leaves no candidate', async () => {
    const { requirement, vendor, managerCookie, recCookie, bossCookie } =
      await placement();
    const mobile = phone();
    const csv = `Full Name,Mobile,Email,Experience,CTC,Consent\nDeepa,${mobile},,,,`;
    const refused = async (
      cookie: string,
      fields: Record<string, string>,
      status: number,
    ) => {
      const res = await run(cookie, csv, fields);
      expect(res.status, JSON.stringify(fields)).toBe(status);
      expect(await prisma.candidate.count({ where: { phone: mobile } })).toBe(
        0,
      );
    };
    // Vendor without the consent confirmation.
    await refused(managerCookie, { vendorId: vendor.id }, 400);
    // A Recruiter has no vendor scope.
    await refused(
      recCookie,
      { vendorId: vendor.id, vendorConsent: 'true' },
      404,
    );
    await refused(managerCookie, { vendorId: 'nope' }, 400);
    await refused(managerCookie, { requirementId: randomUUID() }, 400);
    // A requirement the recruiter does not work on is outside their scope; the Owner sees it.
    const other = await placement();
    await refused(recCookie, { requirementId: other.requirement.id }, 400);
    await prisma.requirement.update({
      where: { id: requirement.id },
      data: { status: 'ON_HOLD' },
    });
    await refused(bossCookie, { requirementId: requirement.id }, 400);
  });

  // T-987: a sheet column fills a custom field; a wrong value rejects only its row, with the form's sentence.
  it('maps columns to custom fields, rejects only a wrong row, and refuses a bad custom mapping', async () => {
    const { rec, recCookie } = await org();
    const tag = randomInt(1e9);
    const mk = async (
      label: string,
      type: 'NUMBER' | 'SELECT',
      options: string[],
    ) => {
      const row = await prisma.candidateField.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          label: `${label} ${tag}`,
          type,
          options,
        },
      });
      fieldIds.push(row.id);
      return row;
    };
    const hours = await mk('Shift hours', 'NUMBER', []);
    const grade = await mk('Grade', 'SELECT', ['A', 'B']);
    const [a, b, c] = [phone(), phone(), phone()];
    const csv = [
      'Full Name,Mobile,Hours,Grade',
      `Deepa,${a},8.5,A`,
      `Deepa,${b},lots,B`,
      `Deepa,${c},,Z`,
    ].join('\n');
    const customMapping = JSON.stringify({
      [hours.id]: 'Hours',
      [grade.id]: 'Grade',
    });
    const mapping = JSON.stringify({ name: 'Full Name', phone: 'Mobile' });
    const res = await post('', recCookie, csv, { mapping, customMapping });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as Result;
    expect(body.imported).toBe(1);
    expect(body.rejected.map((r) => [r.row, r.reason])).toEqual([
      [3, `Enter a number for ${hours.label}.`],
      [4, `Choose one of the listed options for ${grade.label}.`],
    ]);
    const saved = await prisma.candidate.findFirstOrThrow({
      where: { phone: a, ownerId: rec.id },
    });
    expect(saved.customFields).toEqual({ [hours.id]: 8.5, [grade.id]: 'A' });
    // Not a live field, or a column used twice: refused before any row.
    for (const bad of [
      JSON.stringify({ [randomUUID()]: 'Hours' }),
      JSON.stringify({ [hours.id]: 'Mobile' }),
      JSON.stringify({ [hours.id]: 'Nope' }),
    ]) {
      const refused = await post('', recCookie, csv, {
        mapping,
        customMapping: bad,
      });
      expect(refused.status).toBe(400);
    }
  });
});
