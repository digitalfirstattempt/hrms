import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-986 (F-112): the candidate list filters and sorts by a custom field, and the report builder and the Owner's
// bulk export carry one column per live field.
describe('Custom candidate fields: filter, sort, export (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const fieldIds: string[] = [];
  const tag = randomUUID().slice(0, 8);

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function field(
    cookie: string,
    label: string,
    type: string,
    extra: object = {},
  ): Promise<string> {
    const res = await post(cookie, '/candidate-fields', {
      label: `${label} ${tag}`,
      type,
      ...extra,
    }).expect(201);
    fieldIds.push(res.body.id);
    return res.body.id;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.dataExportEvent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.candidateField.deleteMany({ where: { id: { in: fieldIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  }, 120_000);

  it('filters and sorts by a field, and exports one column per live field', async () => {
    const boss = await createDeepa('BOSS');
    const rec = await createDeepa('RECRUITER', boss.id);
    const otherRec = await createDeepa('RECRUITER', boss.id);
    const cBoss = await sessionFor(boss);
    const cRec = await sessionFor(rec);
    const cOther = await sessionFor(otherRec);

    const shift = await field(cBoss, 'Shift', 'SELECT', {
      options: ['Day', 'Night'],
    });
    const years = await field(cBoss, 'Years', 'NUMBER');
    const note = await field(cBoss, 'Remark', 'TEXT');
    const archived = await field(cBoss, 'Old', 'TEXT');

    const add = async (cookie: string, values: object) =>
      (
        await post(cookie, '/candidates', {
          name: 'Deepa',
          phone: randomPhone(),
          customFields: values,
        }).expect(201)
      ).body.id as string;
    const a = await add(cRec, { [shift]: 'Day', [years]: 5, [note]: 'quick' });
    const b = await add(cRec, { [shift]: 'Night', [years]: 2 });
    const c = await add(cRec, { [years]: 9, [archived]: 'gone' });
    await add(cOther, { [shift]: 'Day' });

    // Filter by a choice field: the Recruiter sees only their own candidates.
    const day = await get(
      cRec,
      `/candidates?customField=${shift}&customValue=Day`,
    ).expect(200);
    expect(day.body.items.map((i: { id: string }) => i.id)).toEqual([a]);
    expect(day.body.total).toBe(1);

    // Number, text (contains), and the sentences for a wrong value or field.
    const five = await get(
      cRec,
      `/candidates?customField=${years}&customValue=5`,
    ).expect(200);
    expect(five.body.total).toBe(1);
    const text = await get(
      cRec,
      `/candidates?customField=${note}&customValue=uic`,
    ).expect(200);
    expect(text.body.items[0].id).toBe(a);
    const bad = await get(
      cRec,
      `/candidates?customField=${shift}&customValue=Evening`,
    ).expect(400);
    expect(bad.body.fields.customValue).toHaveLength(1);
    await get(
      cRec,
      `/candidates?customField=${randomUUID()}&customValue=x`,
    ).expect(400);
    await get(cRec, `/candidates?customValue=x`).expect(400);

    // Sort by a number, both ways; candidates with no value come last either way.
    const idsOf = (res: request.Response) =>
      res.body.items.map((i: { id: string }) => i.id);
    const asc = await get(
      cRec,
      `/candidates?sortField=${shift}&sortDir=asc`,
    ).expect(200);
    expect(idsOf(asc)).toEqual([a, b, c]);
    const desc = await get(
      cRec,
      `/candidates?sortField=${shift}&sortDir=desc`,
    ).expect(200);
    expect(idsOf(desc)).toEqual([b, a, c]);
    const num = await get(
      cRec,
      `/candidates?sortField=${years}&sortDir=desc&pageSize=2`,
    ).expect(200);
    expect(idsOf(num)).toEqual([c, a]);
    expect(num.body.total).toBe(3);
    const page2 = await get(
      cRec,
      `/candidates?sortField=${years}&sortDir=desc&pageSize=2&page=2`,
    ).expect(200);
    expect(idsOf(page2)).toEqual([b]);

    // An archived field is no longer filterable or sortable, and gets no column.
    await post(cBoss, `/candidate-fields/${archived}/archive`).expect(200);
    await get(
      cRec,
      `/candidates?customField=${archived}&customValue=gone`,
    ).expect(400);

    // The builder offers and fills one column per live field; its own role gate still applies (Recruiter 403).
    const cols = [`cf:${shift}`, `cf:${years}`, `cf:${note}`];
    const q = cols.map((k) => `columns=${encodeURIComponent(k)}`).join('&');
    const preview = await get(
      cBoss,
      `/report-builder/CANDIDATES?${q}&columns=name`,
    ).expect(200);
    expect(preview.body.columns.map((x: { label: string }) => x.label)).toEqual(
      [`Shift ${tag}`, `Years ${tag}`, `Remark ${tag}`, 'Name'],
    );
    const row = preview.body.items.find(
      (i: { cells: unknown[] }) => i.cells[0] === 'Day' && i.cells[1] === 5,
    );
    expect(row.cells.slice(0, 3)).toEqual(['Day', 5, 'quick']);
    await get(
      cBoss,
      `/report-builder/CANDIDATES?columns=cf:${archived}`,
    ).expect(400);
    await get(cRec, `/report-builder/CANDIDATES?${q}`).expect(403);

    // The Owner's bulk CSV has a header column for every live field, none for the archived one.
    const today = new Date().toISOString().slice(0, 10);
    const csv = await get(
      cBoss,
      `/data-recovery/exports/CANDIDATES?from=${today}&to=${today}`,
    ).expect(200);
    const header = (csv.text as string).split('\r\n')[0];
    for (const label of ['Shift', 'Years', 'Remark']) {
      expect(header).toContain(`${label} ${tag}`);
    }
    expect(header).not.toContain(`Old ${tag}`);
  });
});
