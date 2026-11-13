import { randomInt, randomUUID } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { CANDIDATE_IMPORT_MAX_ROWS } from '@fa/shared';
import { HttpStatus, INestApplication } from '@nestjs/common';
import request from 'supertest';
import { CandidatesService } from './../src/candidates/candidates.service.js';
import { buildZip } from './../src/common/zip.js';
import {
  IMPORT_NEEDS_CONSENT_SOURCE,
  IMPORT_NEEDS_VENDOR_CONSENT,
  IMPORT_ROW_FAILED,
} from './../src/candidate-import/candidate-import.service.js';
import { XLSX_NOT_READABLE } from './../src/candidate-import/xlsx-reader.js';
import {
  IMPORT_ONE_FILE,
  IMPORT_TOO_LARGE,
} from './../src/candidate-import/import-upload.interceptor.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
  type TestUser,
} from './helpers.js';

type Part = { name: string; data: string | Buffer };
type Preview = {
  format: string;
  headers: string[];
  sample: string[][];
  rowCount: number;
};
type Result = {
  imported: number;
  valid: number;
  submitted: number;
  consentRecorded: number;
  rejected: { row: number; reason: string; code: string }[];
};

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

/** A zip written by hand, so a test can choose the compression method, lie about a size or break a header. */
function rawZip(parts: Part[], method = 8): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const part of parts) {
    const data = Buffer.from(part.data);
    const body = method === 8 ? deflateRawSync(data) : data;
    const name = Buffer.from(part.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const WORKBOOK =
  '<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>';
const rels = (target: string) =>
  `<Relationships><Relationship Id="rId1" Type="t" Target="${target}"/></Relationships>`;
const sheetOf = (rows: string) =>
  `<worksheet><sheetData>${rows}</sheetData></worksheet>`;
const inline = (ref: string, text: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;

/** A minimal workbook around one sheet; `shared` and `rels` are left out when null. */
function workbook(
  sheet: string,
  options: {
    shared?: string | null;
    relationships?: string | null;
    book?: string;
    sheetPath?: string;
  } = {},
): Part[] {
  const parts: Part[] = [
    { name: 'xl/workbook.xml', data: options.book ?? WORKBOOK },
    { name: options.sheetPath ?? 'xl/worksheets/sheet1.xml', data: sheet },
  ];
  if (options.relationships !== null) {
    parts.push({
      name: 'xl/_rels/workbook.xml.rels',
      data: options.relationships ?? rels('worksheets/sheet1.xml'),
    });
  }
  if (options.shared) {
    parts.push({ name: 'xl/sharedStrings.xml', data: options.shared });
  }
  return parts;
}

/** Candidate import, the branches the main spec leaves: Excel file shapes, upload limits, cell rules, requirement checks. */
describe('Candidate import, file and row branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let rec: TestUser;
  let accounts: TestUser;
  let recCookie: string;
  let managerCookie: string;
  let bossCookie: string;
  const phones: string[] = [];
  const fieldIds: string[] = [];
  const vendorIds: string[] = [];

  const phone = () => {
    const value = `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
    phones.push(value);
    return value;
  };

  function post(
    path: string,
    cookie: string,
    content: Buffer | string | null,
    fields: Record<string, string> = {},
    filename = 'candidates.xlsx',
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

  const preview = (content: Buffer | string | null) =>
    post('/preview', recCookie, content);
  const importCsv = (csv: string, fields: Record<string, string> = {}) =>
    post('', recCookie, csv, fields, 'candidates.csv');
  const NAME_PHONE = JSON.stringify({ name: 'Name', phone: 'Phone' });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const agency = await prisma.agency.create({
      data: { name: 'Deepa Import Branches' },
    });
    agencyId = agency.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    manager = await createDeepa('MANAGER', boss.id, { agencyId });
    const tl = await createDeepa('TL', manager.id, { agencyId });
    rec = await createDeepa('RECRUITER', tl.id, { agencyId });
    accounts = await createDeepa('ACCOUNTS', manager.id, { agencyId });
    recCookie = await sessionFor(rec);
    managerCookie = await sessionFor(manager);
    bossCookie = await sessionFor(boss);
  });

  afterAll(async () => {
    const candidates = await prisma.candidate.findMany({
      where: { agencyId },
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
    await prisma.prescreenQuestion.deleteMany({
      where: { requirement: { createdById: { in: userIds } } },
    });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { agencyId } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.candidateField.deleteMany({ where: { id: { in: fieldIds } } });
    await prisma.webhookDelivery.deleteMany({
      where: { integration: { createdBy: { agencyId } } },
    });
    await prisma.integration.deleteMany({
      where: { createdBy: { agencyId } },
    });
    await prisma.user.deleteMany({
      where: { agencyId, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { agencyId } });
    await deleteAgencySubscriptions(prisma, [agencyId]);
    await prisma.agency.delete({ where: { id: agencyId } });
    await app.close();
  });

  describe('reading an Excel file', () => {
    it('reads stored parts: shared, inline, boolean, text and number cells, rich text and entities', async () => {
      const shared =
        '<sst><si><t>Phone</t></si><si><r><t>Not</t></r><r><t>es</t></r></si></sst>';
      const rows =
        `<row r="1">${inline('A1', 'Name')}<c r="B1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>` +
        `<row r="2">${inline('A2', 'Deepa &amp; Co &#65;&#x42; &bogus;')}` +
        `<c r="B2"><v>9876543210</v></c><c r="C2" t="str"><v>a &lt; b</v></c><c r="D2" t="b"><v>1</v></c></row>` +
        `<row r="3">${inline('A3', 'Asha')}<c r="B3" t="n"><v>12.5</v></c><c r="C3" t="b"><v>0</v></c>` +
        `<c r="D3" t="s"><v>99</v></c><c r="E3" t="n"/><c r="IW3" t="n"><v>1</v></c><c t="n"><v>2</v></c></row>` +
        `<row r="4"/><row><c r="A5" t="inlineStr"><is><t>No row number</t></is></c></row>`;
      const file = rawZip(workbook(sheetOf(rows), { shared }), 0);
      const res = await preview(file);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as Preview;
      expect(body.format).toBe('XLSX');
      expect(body.headers).toEqual(['Name', 'Phone', 'Notes']);
      expect(body.sample[0]).toEqual([
        'Deepa & Co AB &bogus;',
        '9876543210',
        'a < b',
      ]);
      expect(body.sample[1]).toEqual(['Asha', '12.5', 'FALSE']);
      expect(body.rowCount).toBe(3);
    });

    it('finds the sheet by its relationship, an absolute path, or falls back to sheet1', async () => {
      const row = `<row r="1">${inline('A1', 'Name')}</row><row r="2">${inline('A2', 'Deepa')}</row>`;
      const sheet = sheetOf(row);
      const cases: [string, Part[]][] = [
        [
          'absolute target',
          workbook(sheet, {
            relationships: rels('/xl/worksheets/other.xml'),
            sheetPath: 'xl/worksheets/other.xml',
          }),
        ],
        ['no relationships part', workbook(sheet, { relationships: null })],
        [
          'relationship id not listed',
          workbook(sheet, {
            relationships:
              '<Relationships><Relationship Id="rId7" Target="x.xml"/></Relationships>',
          }),
        ],
        [
          'relationship without a target',
          workbook(sheet, {
            relationships:
              '<Relationships><Relationship Id="rId1"/></Relationships>',
          }),
        ],
        ['workbook with no sheet', workbook(sheet, { book: '<workbook/>' })],
      ];
      for (const [name, parts] of cases) {
        const res = await preview(rawZip(parts));
        expect(res.status, name).toBe(200);
        expect((res.body as Preview).headers, name).toEqual(['Name']);
      }
    });

    it('refuses an archive it cannot read with one sentence', async () => {
      const good = workbook(
        sheetOf(`<row r="1">${inline('A1', 'Name')}</row>`),
      );
      const intact = rawZip(good);
      const centralAt = intact.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      const endAt = intact.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      const mutate = (edit: (copy: Buffer) => void) => {
        const copy = Buffer.from(intact);
        edit(copy);
        return copy;
      };
      const many = buildZip(
        Array.from({ length: 201 }, (_, i) => ({
          name: `f${i}.txt`,
          content: Buffer.from('x'),
        })),
      );
      const cases: [string, Buffer][] = [
        [
          'no end record',
          Buffer.concat([intact.subarray(0, 4), Buffer.alloc(60)]),
        ],
        ['too many entries', many],
        [
          'central header damaged',
          mutate((b) => b.writeUInt32LE(0, centralAt)),
        ],
        [
          'directory points past the file',
          mutate((b) => b.writeUInt32LE(b.length, endAt + 16)),
        ],
        [
          'local header damaged',
          mutate((b) => b.writeUInt32LE(5, centralAt + 42)),
        ],
        [
          'compressed size past the file',
          mutate((b) => b.writeUInt32LE(0x7fffffff, centralAt + 20)),
        ],
        [
          'unpacked size over the limit',
          mutate((b) => b.writeUInt32LE(32 * 1024 * 1024, centralAt + 24)),
        ],
        ['unknown compression', rawZip(good, 99)],
        [
          'deflate data broken',
          mutate((b) => {
            const at = 30 + 'xl/workbook.xml'.length;
            b.fill(0xff, at, at + 12);
          }),
        ],
        ['no workbook', rawZip([{ name: 'xl/other.xml', data: '<x/>' }])],
        [
          'sheet part missing',
          rawZip([
            { name: 'xl/workbook.xml', data: WORKBOOK },
            { name: 'xl/_rels/workbook.xml.rels', data: rels('gone.xml') },
          ]),
        ],
      ];
      for (const [name, file] of cases) {
        const res = await preview(file);
        expect(res.status, name).toBe(400);
        expect((res.body as { message: string }).message, name).toBe(
          XLSX_NOT_READABLE,
        );
      }
    });

    it('stops reading a sheet that has more rows than the limit', async () => {
      const rows = Array.from(
        { length: CANDIDATE_IMPORT_MAX_ROWS + 20 },
        (_, i) =>
          `<row r="${i + 1}">${inline(`A${i + 1}`, `Deepa ${i}`)}</row>`,
      ).join('');
      const res = await preview(rawZip(workbook(sheetOf(rows))));
      expect(res.status).toBe(400);
      expect((res.body as { message: string }).message).toContain(
        `at most ${CANDIDATE_IMPORT_MAX_ROWS}`,
      );
    });
  });

  describe('upload limits and body fields', () => {
    it('refuses a file over the size limit and a second file, each with its own sentence', async () => {
      const big = await importCsv('x'.repeat(3 * 1024 * 1024), {
        mapping: NAME_PHONE,
      });
      expect(big.status).toBe(400);
      expect((big.body as { message: string }).message).toBe(IMPORT_TOO_LARGE);
      const two = await request(app.getHttpServer())
        .post('/api/v1/candidates/import/preview')
        .set('Cookie', recCookie)
        .set('X-Requested-With', 'fetch')
        .attach('file', Buffer.from('Name\nDeepa'), 'a.csv')
        .attach('file', Buffer.from('Name\nAsha'), 'b.csv');
      expect(two.status).toBe(400);
      expect((two.body as { message: string }).message).toBe(IMPORT_ONE_FILE);
    });

    it('is 403 for Accounts and 400 for a malformed field value', async () => {
      const csv = `Name,Phone\nDeepa,${phone()}`;
      const accountsCookie = await sessionFor(accounts);
      await post('/preview', accountsCookie, csv, {}, 'a.csv').expect(403);
      const bad: Record<string, string>[] = [
        { validateOnly: 'maybe' },
        { vendorConsent: 'maybe' },
        { vendorId: 'not-a-uuid' },
        { requirementId: 'not-a-uuid' },
        { consentSource: 'TELEPATHY' },
      ];
      for (const fields of bad) {
        const res = await importCsv(csv, { mapping: NAME_PHONE, ...fields });
        expect(res.status, JSON.stringify(fields)).toBe(400);
      }
    });

    it('accepts true and false in any case or spacing, and needs a source when consent is mapped', async () => {
      const value = phone();
      const csv = `Name,Phone,Agreed\nDeepa,${value},yes`;
      const dry = await importCsv(csv, {
        mapping: NAME_PHONE,
        validateOnly: ' TRUE ',
      });
      expect(dry.status).toBe(200);
      expect((dry.body as Result).valid).toBe(1);
      const noSource = await importCsv(csv, {
        mapping: JSON.stringify({
          name: 'Name',
          phone: 'Phone',
          consent: 'Agreed',
        }),
        vendorConsent: 'FALSE',
      });
      expect(noSource.status).toBe(400);
      expect((noSource.body as { message: string }).message).toBe(
        IMPORT_NEEDS_CONSENT_SOURCE,
      );
      expect(await prisma.candidate.count({ where: { phone: value } })).toBe(0);
    });
  });

  describe('cell rules', () => {
    const mapping = JSON.stringify({
      name: 'Name',
      phone: 'Phone',
      email: 'Email',
      experienceMonths: 'Months',
      currentCtc: 'Current',
      expectedCtc: 'Expected',
      noticePeriodDays: 'Notice',
      ownsTwoWheeler: 'Bike',
      consent: 'Agreed',
    });
    const head = 'Name,Phone,Email,Months,Current,Expected,Notice,Bike,Agreed';

    it('names the cell that is wrong, and accepts yes or no words, rupee formats and empty cells', async () => {
      const email = `deepa+${randomUUID()}@example.test`;
      const [ok, noWords, badMonths, badCtc, bigCtc, badExpected, badNotice] = [
        phone(),
        phone(),
        phone(),
        phone(),
        phone(),
        phone(),
        phone(),
      ];
      const [badBike, badConsent, badEmail] = [phone(), phone(), phone()];
      const rows = [
        `Deepa,${ok},${email},24,"4,50,000.50",₹ 500000,30,Yes,yes`,
        `Deepa,${noWords},,,,,,No,no`,
        `Deepa,${badMonths},,two,,,,,`,
        `Deepa,${badCtc},,,abc,,,,`,
        `Deepa,${bigCtc},,,1234567890123,,,,`,
        `Deepa,${badExpected},,,,12.345,,,`,
        `Deepa,${badNotice},,,,,soon,,`,
        `Deepa,${badBike},,,,,,perhaps,`,
        `Deepa,${badConsent},,,,,,,maybe`,
        `Deepa,${badEmail},not-an-email,,,,,,`,
      ];
      const res = await importCsv([head, ...rows].join('\n'), {
        mapping,
        consentSource: 'WRITTEN',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as Result;
      expect(body.imported).toBe(2);
      expect(body.consentRecorded).toBe(1);
      expect(body.rejected.map((r) => [r.row, r.code])).toEqual([
        [4, 'INVALID'],
        [5, 'INVALID'],
        [6, 'INVALID'],
        [7, 'INVALID'],
        [8, 'INVALID'],
        [9, 'INVALID'],
        [10, 'INVALID'],
        [11, 'INVALID'],
      ]);
      expect(body.rejected[0].reason).toBe(
        'Enter the experience in whole months.',
      );
      expect(body.rejected[1].reason).toContain('current CTC');
      expect(body.rejected[3].reason).toContain('expected CTC');
      expect(body.rejected[4].reason).toContain('notice period');
      expect(body.rejected[5].reason).toBe('Two-wheeler must be yes or no.');
      expect(body.rejected[6].reason).toBe('Consent must be yes or no.');
      const saved = await prisma.candidate.findFirstOrThrow({
        where: { phone: ok, agencyId },
      });
      expect(saved.currentCtcPaise).toBe(45_000_050);
      expect(saved.expectedCtcPaise).toBe(50_000_000);
      expect(saved.ownsTwoWheeler).toBe(true);
      const second = await prisma.candidate.findFirstOrThrow({
        where: { phone: noWords, agencyId },
      });
      expect(second.ownsTwoWheeler).toBe(false);
    });

    it('rejects a repeated phone or email inside the file, pointing at the first row', async () => {
      const [first, second] = [phone(), phone()];
      const email = `deepa+${randomUUID()}@example.test`;
      const csv = [
        'Name,Phone,Email',
        `Deepa,${first},${email}`,
        `Deepa,${first},`,
        `Deepa,${second},${email}`,
      ].join('\n');
      const res = await importCsv(csv, {
        mapping: JSON.stringify({
          name: 'Name',
          phone: 'Phone',
          email: 'Email',
        }),
      });
      const body = res.body as Result;
      expect(body.imported).toBe(1);
      expect(body.rejected.map((r) => [r.row, r.code, r.reason])).toEqual([
        [
          3,
          'DUPLICATE_IN_FILE',
          'This phone number is already on row 2 of this file.',
        ],
        [
          4,
          'DUPLICATE_IN_FILE',
          'This email is already on row 2 of this file.',
        ],
      ]);
    });

    it('maps yes and no and numbers into custom fields, and keeps a row with no custom value', async () => {
      const tag = randomInt(1e9);
      const make = async (
        label: string,
        type: 'BOOLEAN' | 'NUMBER' | 'TEXT',
      ) => {
        const row = await prisma.candidateField.create({
          data: { agencyId, label: `${label} ${tag}`, type, options: [] },
        });
        fieldIds.push(row.id);
        return row;
      };
      const driver = await make('Drives', 'BOOLEAN');
      const shifts = await make('Shifts', 'NUMBER');
      const note = await make('Remark', 'TEXT');
      const [a, b, c, d] = [phone(), phone(), phone(), phone()];
      const csv = [
        'Name,Phone,Drives,Shifts,Remark',
        `Deepa,${a},Yes,3,fine`,
        `Deepa,${b},no,-2.5,`,
        `Deepa,${c},,,`,
        `Deepa,${d},sometimes,x,`,
      ].join('\n');
      const res = await importCsv(csv, {
        mapping: NAME_PHONE,
        customMapping: JSON.stringify({
          [driver.id]: 'Drives',
          [shifts.id]: 'Shifts',
          [note.id]: 'Remark',
        }),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as Result;
      expect(body.imported).toBe(3);
      expect(body.rejected.map((r) => r.row)).toEqual([5]);
      const first = await prisma.candidate.findFirstOrThrow({
        where: { phone: a, agencyId },
      });
      expect(first.customFields).toEqual({
        [driver.id]: true,
        [shifts.id]: 3,
        [note.id]: 'fine',
      });
      const second = await prisma.candidate.findFirstOrThrow({
        where: { phone: b, agencyId },
      });
      expect(second.customFields).toEqual({
        [driver.id]: false,
        [shifts.id]: -2.5,
      });
      const third = await prisma.candidate.findFirstOrThrow({
        where: { phone: c, agencyId },
      });
      expect(third.customFields).toEqual({});
    });

    it('reports a row that failed for a reason of its own and carries on with the rest', async () => {
      const [first, second, third] = [phone(), phone(), phone()];
      const candidates = app.get(CandidatesService);
      const create = candidates.create.bind(candidates);
      const spy = vi
        .spyOn(candidates, 'create')
        .mockRejectedValueOnce(new Error('disk on fire'))
        .mockRejectedValueOnce('not an error object')
        .mockImplementation((...args) => create(...args));
      try {
        const res = await importCsv(
          `Name,Phone\nDeepa,${first}\nDeepa,${second}\nDeepa,${third}`,
          { mapping: NAME_PHONE },
        );
        const body = res.body as Result;
        expect(body.imported).toBe(1);
        expect(body.rejected.map((r) => [r.row, r.code, r.reason])).toEqual([
          [2, 'FAILED', IMPORT_ROW_FAILED],
          [3, 'FAILED', IMPORT_ROW_FAILED],
        ]);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('vendor and requirement', () => {
    async function openRequirement(
      data: {
        status?: 'OPEN' | 'ON_HOLD';
        approval?: 'PENDING' | 'APPROVED';
      } = {},
      clientArchived = false,
    ) {
      const client = await prisma.client.create({
        data: {
          agencyId,
          name: `Deepa ${randomUUID().slice(0, 8)} Textiles`,
          managerId: manager.id,
          createdById: boss.id,
          archivedAt: clientArchived ? new Date() : null,
        },
        select: { id: true },
      });
      return prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Telecaller ${randomUUID().slice(0, 8)}`,
          createdById: manager.id,
          status: data.status ?? 'OPEN',
          approvalStatus: data.approval ?? 'APPROVED',
          assignments: {
            create: { userId: rec.id, assignedById: manager.id },
          },
        },
        select: { id: true },
      });
    }

    it('refuses a requirement that is archived-client, on hold or not approved, before any row is read', async () => {
      const value = phone();
      const csv = `Name,Phone\nDeepa,${value}`;
      const cases: [string, string, string][] = [
        ['client archived', (await openRequirement({}, true)).id, 'archived'],
        ['on hold', (await openRequirement({ status: 'ON_HOLD' })).id, 'open'],
        [
          'not approved',
          (await openRequirement({ approval: 'PENDING' })).id,
          'approved',
        ],
        ['unknown', randomUUID(), 'requirement'],
      ];
      for (const [name, requirementId, word] of cases) {
        const res = await importCsv(csv, {
          mapping: NAME_PHONE,
          requirementId,
        });
        expect(res.status, name).toBe(400);
        expect(
          (res.body as { message: string }).message.toLowerCase(),
          name,
        ).toContain(word);
      }
      expect(await prisma.candidate.count({ where: { phone: value } })).toBe(0);
    });

    it('needs the vendor consent to be true, and refuses a vendor outside the caller’s scope', async () => {
      const vendor = await prisma.vendor.create({
        data: {
          agencyId,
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
      const csv = `Name,Phone\nDeepa,${phone()}`;
      const noConsent = await post('', managerCookie, csv, {
        mapping: NAME_PHONE,
        vendorId: vendor.id,
      });
      expect(noConsent.status).toBe(400);
      expect((noConsent.body as { message: string }).message).toBe(
        IMPORT_NEEDS_VENDOR_CONSENT,
      );
      const falseConsent = await post('', managerCookie, csv, {
        mapping: NAME_PHONE,
        vendorId: vendor.id,
        vendorConsent: 'false',
      });
      expect(falseConsent.status).toBe(400);
      const recruiter = await importCsv(csv, {
        mapping: NAME_PHONE,
        vendorId: vendor.id,
        vendorConsent: 'true',
      });
      expect(recruiter.status).toBe(HttpStatus.NOT_FOUND);
      const unknown = await post('', bossCookie, csv, {
        mapping: NAME_PHONE,
        vendorId: randomUUID(),
        vendorConsent: 'true',
      });
      expect(unknown.status).toBe(HttpStatus.NOT_FOUND);
    });

    it('lists every row a requirement with mandatory screening refuses and saves no candidate for it', async () => {
      const requirement = await openRequirement();
      await prisma.prescreenQuestion.create({
        data: {
          requirementId: requirement.id,
          text: 'Own laptop?',
          type: 'YES_NO',
          mandatory: true,
        },
      });
      const [first, second] = [phone(), phone()];
      const res = await importCsv(
        `Name,Phone\nDeepa,${first}\nDeepa,${second}`,
        { mapping: NAME_PHONE, requirementId: requirement.id },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const body = res.body as Result;
      expect(body.imported).toBe(0);
      expect(body.submitted).toBe(0);
      expect(body.rejected.map((r) => r.code)).toEqual([
        'NOT_SUBMITTED',
        'NOT_SUBMITTED',
      ]);
      expect(
        await prisma.candidate.count({
          where: { phone: { in: [first, second] } },
        }),
      ).toBe(0);
    });
  });
});
