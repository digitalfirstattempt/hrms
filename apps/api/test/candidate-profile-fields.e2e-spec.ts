import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

function randomPhone(): string {
  return `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** A one-page PDF with one line of text per entry, written by hand so the test needs no library. */
function pdfWith(lines: string[]): Buffer {
  const content = `BT /F1 12 Tf 14 TL 50 750 Td ${lines
    .map((l) => `(${l.replace(/[()\\]/g, '')}) Tj T*`)
    .join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/**
 * Candidate profile and contact outcome fields (T-1647, FLOW-026 to FLOW-028): date of birth, gender, sector and
 * who the CV was shared with are saved and returned; a resume is read for the form without being stored; a Not
 * connected contact must say why.
 */
describe('Candidate profile fields (e2e, T-1647)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const candidateIds: string[] = [];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.candidateContact.deleteMany({
      where: { candidateId: { in: candidateIds } },
    });
    await prisma.candidate.deleteMany({ where: { id: { in: candidateIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function recruiter() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const rec = await createDeepa('RECRUITER', tl.id);
    return { rec, cookie: await sessionFor(rec) };
  }

  async function post(cookie: string, body: object) {
    return http()
      .post('/api/v1/candidates')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  it('saves and returns date of birth, gender, sector and who the CV was shared with, and clears them', async () => {
    const { cookie } = await recruiter();
    const created = await post(cookie, {
      name: 'Deepa',
      phone: randomPhone(),
      dateOfBirth: '1995-03-10',
      gender: 'FEMALE',
      sector: ' Retail ',
      cvSharedWith: 'Deepa (manager)',
    }).then((r) => {
      expect(r.status).toBe(201);
      return r.body;
    });
    candidateIds.push(created.id);
    expect(created).toMatchObject({
      dateOfBirth: '1995-03-10',
      gender: 'FEMALE',
      sector: 'Retail',
      cvSharedWith: 'Deepa (manager)',
    });

    const cleared = await http()
      .patch(`/api/v1/candidates/${created.id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ dateOfBirth: null, gender: null, cvSharedWith: '' })
      .expect(200);
    expect(cleared.body).toMatchObject({
      dateOfBirth: null,
      gender: null,
      sector: 'Retail',
      cvSharedWith: null,
    });

    const read = await http()
      .get(`/api/v1/candidates/${created.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(read.body.sector).toBe('Retail');
  });

  it('refuses a future date of birth, a made-up date and an unknown gender (400)', async () => {
    const { cookie } = await recruiter();
    const base = { name: 'Deepa', phone: randomPhone() };
    const future = await post(cookie, { ...base, dateOfBirth: '2999-01-01' });
    expect(future.status).toBe(400);
    expect(JSON.stringify(future.body)).toContain('future');
    const fake = await post(cookie, { ...base, dateOfBirth: '2020-02-31' });
    expect(fake.status).toBe(400);
    const gender = await post(cookie, { ...base, gender: 'ROBOT' });
    expect(gender.status).toBe(400);
  });

  it('reads a resume for the form without storing anything', async () => {
    const { cookie } = await recruiter();
    // Counted for this file's people only: other files add candidates to the shared database meanwhile (T-1932).
    const mine = () =>
      prisma.candidate.count({ where: { ownerId: { in: userIds } } });
    const before = await mine();
    const res = await http()
      .post('/api/v1/candidates/resume-parse')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach(
        'file',
        pdfWith([
          'Deepa Sharma',
          'Email: deepa.sharma@example.test',
          'Mobile: +91 98765 43210',
          'Date of Birth: 10/03/1995',
          'Gender: Female',
          'Key Skills: Tally, GST filing',
          'Education',
          'B.Com 2016',
        ]),
        'Deepa.pdf',
      )
      .expect(200);
    expect(res.body).toEqual({
      textFound: true,
      name: 'Deepa Sharma',
      phone: '9876543210',
      email: 'deepa.sharma@example.test',
      dateOfBirth: '1995-03-10',
      gender: 'FEMALE',
      skills: 'Tally, GST filing',
      education: 'B.Com',
      // The resume states no total experience (T-2354).
      experienceMonths: null,
    });
    expect(await mine()).toBe(before);
  });

  it('answers textFound false for a file with no readable text, and 400 for a wrong type or no file', async () => {
    const { cookie } = await recruiter();
    const empty = await http()
      .post('/api/v1/candidates/resume-parse')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from('%PDF-1.4\nnot really a pdf'), 'Deepa.pdf')
      .expect(200);
    expect(empty.body).toMatchObject({ textFound: false, name: null });
    await http()
      .post('/api/v1/candidates/resume-parse')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .attach('file', Buffer.from('hello'), 'Deepa.txt')
      .expect(400);
    await http()
      .post('/api/v1/candidates/resume-parse')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(400);
  });

  it('a Not connected contact needs a reason; with one it is logged', async () => {
    const { cookie } = await recruiter();
    const created = await post(cookie, { name: 'Deepa', phone: randomPhone() });
    candidateIds.push(created.body.id);
    const url = `/api/v1/candidates/${created.body.id}/contacts`;
    const send = (body: object) =>
      http()
        .post(url)
        .set('Cookie', cookie)
        .set('X-Requested-With', 'fetch')
        .send(body);

    const none = await send({ channel: 'CALL', outcome: 'NOT_CONNECTED' });
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body)).toContain('reason');
    const blank = await send({
      channel: 'CALL',
      outcome: 'NOT_CONNECTED',
      note: '   ',
    });
    expect(blank.status).toBe(400);

    const ok = await send({
      channel: 'CALL',
      outcome: 'NOT_CONNECTED',
      note: 'Phone switched off',
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      outcome: 'NOT_CONNECTED',
      note: 'Phone switched off',
    });

    // Every other outcome but Interested needs a reason too (T-2355).
    const plain = await send({ channel: 'CALL', outcome: 'NO_RESPONSE' });
    expect(plain.status).toBe(400);
    const interested = await send({ channel: 'CALL', outcome: 'INTERESTED' });
    expect(interested.status).toBe(201);
  });

  it('saves skills, finds the candidate by a skill, and clears them (T-1713)', async () => {
    const { cookie } = await recruiter();
    const skill = `Tally${randomInt(100_000, 999_999)}`;
    const created = await post(cookie, {
      name: 'Deepa',
      phone: randomPhone(),
      skills: `  ${skill}, GST filing `,
    });
    expect(created.status).toBe(201);
    candidateIds.push(created.body.id);
    expect(created.body.skills).toBe(`${skill}, GST filing`);
    const found = await http()
      .get(`/api/v1/candidates?q=${skill.toLowerCase()}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(found.body.items.map((c: { id: string }) => c.id)).toEqual([
      created.body.id,
    ]);
    const cleared = await http()
      .patch(`/api/v1/candidates/${created.body.id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ skills: '' })
      .expect(200);
    expect(cleared.body.skills).toBeNull();
    const long = await post(cookie, {
      name: 'Deepa',
      phone: randomPhone(),
      skills: 'x'.repeat(501),
    });
    expect(long.status).toBe(400);
  });

  it('logs a Connected outcome only with a reason (T-1713, T-2355, FLOW-028)', async () => {
    const { cookie } = await recruiter();
    const created = await post(cookie, { name: 'Deepa', phone: randomPhone() });
    candidateIds.push(created.body.id);
    const res = await http()
      .post(`/api/v1/candidates/${created.body.id}/contacts`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({
        channel: 'CALL',
        outcome: 'CONTACTED',
        note: 'Will think it over',
      })
      .expect(201);
    expect(res.body).toMatchObject({
      outcome: 'CONTACTED',
      note: 'Will think it over',
    });
    await http()
      .post(`/api/v1/candidates/${created.body.id}/contacts`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ channel: 'CALL', outcome: 'CONTACTED' })
      .expect(400);
  });

  it('the database refuses a Not connected row without a reason', async () => {
    const { rec } = await recruiter();
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: 'Deepa',
        phone: randomPhone(),
        ownerId: rec.id,
      },
      select: { id: true },
    });
    candidateIds.push(candidate.id);
    await expect(
      prisma.candidateContact.create({
        data: {
          candidateId: candidate.id,
          contactedById: rec.id,
          channel: 'CALL',
          outcome: 'NOT_CONNECTED',
          note: null,
        },
      }),
    ).rejects.toThrow();
  });
});
