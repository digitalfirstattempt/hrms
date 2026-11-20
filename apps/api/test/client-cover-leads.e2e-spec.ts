import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { ClientCoversService } from './../src/clients/client-covers.service.js';
import { addDays, indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

/**
 * A client-manager cover also carries the covered person's open prospects and their inquiries (T-2156, D-22156, Excel
 * FLOW-011). Acceptance: while the cover runs, the covered Manager's source-routed (and this client's) open prospects
 * and their inquiries are the covering person's, a new inquiry routed to the covered Manager goes to the cover, and on
 * the day after the end date all of them are back, each step with a move row (Audit Center) and a notice to both people.
 * Runs in its own agency, so its source routing rule touches no other spec.
 */
describe('Client cover carries prospects and inquiries (e2e, T-2156)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let covers: ClientCoversService;
  let agencyId: string;
  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);

  const send = (
    method: 'post' | 'put',
    cookie: string,
    url: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${url}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function setup() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const other = await createDeepa('MANAGER', boss.id);
    const client = async (name: string) =>
      (
        await prisma.client.create({
          data: {
            agencyId,
            name,
            managerId: manager.id,
            createdById: manager.id,
          },
          select: { id: true },
        })
      ).id;
    const clientId = await client('Deepa Looms');
    const otherClientId = await client('Deepa Mills');
    const inquiry = (clientRef: string | null) =>
      prisma.clientInquiry.create({
        data: {
          agencyId,
          source: 'REFERRAL',
          name: 'Deepa',
          message: 'We need staff.',
          clientId: clientRef,
          assigneeId: manager.id,
        },
        select: { id: true },
      });
    const prospect = (
      company: string,
      extra: { inquiryId?: string; stage?: 'WON' } = {},
    ) =>
      prisma.clientProspect.create({
        data: {
          agencyId,
          company,
          source: 'REFERRAL',
          ownerId: manager.id,
          ...extra,
        },
        select: { id: true },
      });
    const routed = await inquiry(null);
    const aboutOther = await inquiry(otherClientId);
    const p = {
      manual: await prospect('Deepa Manual'),
      routed: await prospect('Deepa Routed', { inquiryId: routed.id }),
      aboutOther: await prospect('Deepa Other', { inquiryId: aboutOther.id }),
      won: await prospect('Deepa Won', { stage: 'WON' }),
    };
    return {
      boss,
      manager,
      other,
      clientId,
      p,
      routedInquiryId: routed.id,
      aboutOtherInquiryId: aboutOther.id,
      cookie: await sessionFor(manager),
    };
  }

  const ownerOf = async (id: string) =>
    (
      await prisma.clientProspect.findUniqueOrThrow({
        where: { id },
        select: { ownerId: true },
      })
    ).ownerId;
  const assigneeOf = async (id: string) =>
    (
      await prisma.clientInquiry.findUniqueOrThrow({
        where: { id },
        select: { assigneeId: true },
      })
    ).assigneeId;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    covers = app.get(ClientCoversService);
    agencyId = await useOwnAgency();
  });

  afterAll(async () => {
    const people = { in: userIds };
    await prisma.clientCover.deleteMany({ where: { createdById: people } });
    await prisma.clientProspectChange.deleteMany({
      where: { changedById: people },
    });
    await prisma.clientProspect.deleteMany({ where: { agencyId } });
    await prisma.clientInquiry.deleteMany({ where: { agencyId } });
    await prisma.clientInquiryRouteChange.deleteMany({ where: { agencyId } });
    await prisma.clientInquiryRoute.deleteMany({ where: { agencyId } });
    await prisma.notification.deleteMany({ where: { userId: people } });
    await prisma.clientChange.deleteMany({ where: { client: { agencyId } } });
    await prisma.client.deleteMany({ where: { agencyId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: people, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: people } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('moves open prospects and their inquiries to the cover, routes new ones there, and hands all back after the end', async () => {
    const s = await setup();
    const res = await send('post', s.cookie, `/clients/${s.clientId}/covers`, {
      toUserId: s.other.id,
      startsOn: today(),
      endsOn: addDays(today(), 2),
    }).expect(201);
    expect(res.body.status).toBe('ACTIVE');
    const coverId: string = res.body.id;

    // Started: the manual and the source-routed prospect (with its inquiry) moved; another client's and a won one stayed.
    expect(await ownerOf(s.p.manual.id)).toBe(s.other.id);
    expect(await ownerOf(s.p.routed.id)).toBe(s.other.id);
    expect(await assigneeOf(s.routedInquiryId)).toBe(s.other.id);
    expect(await ownerOf(s.p.aboutOther.id)).toBe(s.manager.id);
    expect(await assigneeOf(s.aboutOtherInquiryId)).toBe(s.manager.id);
    expect(await ownerOf(s.p.won.id)).toBe(s.manager.id);

    // The covering Manager reads the moved inquiry; the away Manager no longer does.
    const otherCookie = await sessionFor(s.other);
    const theirs = await http()
      .get('/api/v1/client-inquiries')
      .set('Cookie', otherCookie)
      .expect(200);
    expect(theirs.body.items.map((i: { id: string }) => i.id)).toContain(
      s.routedInquiryId,
    );
    const mine = await http()
      .get('/api/v1/client-inquiries')
      .set('Cookie', s.cookie)
      .expect(200);
    expect(mine.body.items.map((i: { id: string }) => i.id)).toEqual([
      s.aboutOtherInquiryId,
    ]);

    // A new source-routed inquiry for the away Manager goes to the cover.
    const bossCookie = await sessionFor(s.boss);
    await send('put', bossCookie, '/client-inquiry-routes/REFERRAL', {
      assigneeId: s.manager.id,
    }).expect(200);
    const fresh = await send('post', bossCookie, '/client-inquiries', {
      source: 'REFERRAL',
      name: 'Deepa',
      company: 'Deepa Fresh',
      message: 'Please call us.',
    }).expect(201);
    expect(fresh.body.assignee.id).toBe(s.other.id);
    const freshProspectId: string = fresh.body.prospectId;
    expect(await ownerOf(freshProspectId)).toBe(s.other.id);

    const startNotices = await prisma.notification.findMany({
      where: { documentKey: `client-cover:${coverId}:leads-started` },
      select: { userId: true, kind: true, message: true },
    });
    expect(startNotices.map((n) => n.userId).sort()).toEqual(
      [s.manager.id, s.other.id].sort(),
    );
    expect(startNotices.every((n) => n.kind === 'CLIENT_INQUIRY_ROUTED')).toBe(
      true,
    );
    expect(
      startNotices.find((n) => n.userId === s.other.id)?.message,
    ).toContain('2 open client prospects and their inquiries are yours until');

    // Still covered on the last day; back the day after.
    await covers.processDue(day(2));
    expect(await ownerOf(s.p.manual.id)).toBe(s.other.id);
    await covers.processDue(day(3));
    for (const id of [s.p.manual.id, s.p.routed.id, freshProspectId]) {
      expect(await ownerOf(id)).toBe(s.manager.id);
    }
    expect(await assigneeOf(s.routedInquiryId)).toBe(s.manager.id);
    expect(await assigneeOf(fresh.body.id)).toBe(s.manager.id);

    const moves = await prisma.clientLeadCoverMove.findMany({
      where: { coverId },
      select: {
        prospectId: true,
        inquiryId: true,
        back: true,
        fromUserId: true,
        toUserId: true,
        changedById: true,
      },
    });
    const key = (m: (typeof moves)[number]) =>
      `${m.prospectId}:${m.back ? 'back' : 'out'}:${m.inquiryId ?? '-'}:${m.fromUserId}>${m.toUserId}`;
    expect(moves.map(key).sort()).toEqual(
      [
        `${s.p.manual.id}:out:-:${s.manager.id}>${s.other.id}`,
        `${s.p.routed.id}:out:${s.routedInquiryId}:${s.manager.id}>${s.other.id}`,
        `${freshProspectId}:out:${fresh.body.id}:${s.manager.id}>${s.other.id}`,
        `${s.p.manual.id}:back:-:${s.other.id}>${s.manager.id}`,
        `${s.p.routed.id}:back:${s.routedInquiryId}:${s.other.id}>${s.manager.id}`,
        `${freshProspectId}:back:${fresh.body.id}:${s.other.id}>${s.manager.id}`,
      ].sort(),
    );
    expect(moves.every((m) => m.changedById === s.manager.id)).toBe(true);

    const endNotices = await prisma.notification.findMany({
      where: { documentKey: `client-cover:${coverId}:leads-ended` },
      select: { userId: true, message: true },
    });
    expect(
      endNotices.find((n) => n.userId === s.manager.id)?.message,
    ).toContain(
      '3 open client prospects and their inquiries are back with you',
    );

    // The Audit Center lists the moves under Clients.
    const audit = await http()
      .get(`/api/v1/audit-events?actorId=${s.manager.id}&area=CLIENTS`)
      .set('Cookie', bossCookie)
      .expect(200);
    const actions = audit.body.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'Prospect moved to a cover',
        'Prospect handed back after a cover',
      ]),
    );
  });

  it('hands back an inquiry about the covered client logged during the cover, but not a prospect the cover won or archived', async () => {
    const s = await setup();
    const res = await send('post', s.cookie, `/clients/${s.clientId}/covers`, {
      toUserId: s.other.id,
      startsOn: today(),
      endsOn: addDays(today(), 2),
    }).expect(201);
    const coverId: string = res.body.id;

    // The client's manager is now the covering Manager, so the inquiry about it goes to them.
    const bossCookie = await sessionFor(s.boss);
    const aboutClient = await send('post', bossCookie, '/client-inquiries', {
      source: 'REFERRAL',
      name: 'Deepa',
      company: 'Deepa Looms Branch',
      message: 'More staff, please.',
      clientId: s.clientId,
    }).expect(201);
    expect(aboutClient.body.assignee.id).toBe(s.other.id);
    const aboutProspectId: string = aboutClient.body.prospectId;

    // The covering Manager wins one moved prospect and archives another during the cover.
    await prisma.clientProspect.update({
      where: { id: s.p.manual.id },
      data: { stage: 'WON' },
    });
    await prisma.clientProspect.update({
      where: { id: s.p.routed.id },
      data: { archivedAt: new Date() },
    });

    await covers.processDue(day(3));
    expect(await ownerOf(aboutProspectId)).toBe(s.manager.id);
    expect(await assigneeOf(aboutClient.body.id)).toBe(s.manager.id);
    expect(await ownerOf(s.p.manual.id)).toBe(s.other.id);
    expect(await ownerOf(s.p.routed.id)).toBe(s.other.id);
    expect(await assigneeOf(s.routedInquiryId)).toBe(s.other.id);

    const back = await prisma.clientLeadCoverMove.findMany({
      where: { coverId, back: true },
      select: { prospectId: true, inquiryId: true },
    });
    expect(back).toEqual([
      { prospectId: aboutProspectId, inquiryId: aboutClient.body.id },
    ]);
    const out = await prisma.clientLeadCoverMove.findFirstOrThrow({
      where: { coverId, prospectId: aboutProspectId, back: false },
      select: { fromUserId: true, toUserId: true },
    });
    expect(out).toEqual({ fromUserId: s.manager.id, toUserId: s.other.id });
  });

  it('a cancelled running cover hands back at once, but not a prospect someone moved on meanwhile', async () => {
    const s = await setup();
    const res = await send('post', s.cookie, `/clients/${s.clientId}/covers`, {
      toUserId: s.other.id,
      startsOn: today(),
      endsOn: addDays(today(), 5),
    }).expect(201);
    expect(await ownerOf(s.p.routed.id)).toBe(s.other.id);
    // The covering Manager passed one prospect to the Owner during the cover.
    await prisma.clientProspect.update({
      where: { id: s.p.manual.id },
      data: { ownerId: s.boss.id },
    });
    await send(
      'post',
      s.cookie,
      `/clients/${s.clientId}/covers/${res.body.id}/cancel`,
    ).expect(200);
    expect(await ownerOf(s.p.routed.id)).toBe(s.manager.id);
    expect(await assigneeOf(s.routedInquiryId)).toBe(s.manager.id);
    expect(await ownerOf(s.p.manual.id)).toBe(s.boss.id);
    expect(
      await prisma.clientLeadCoverMove.count({
        where: { coverId: res.body.id, back: true },
      }),
    ).toBe(1);
  });

  it('a waiting cover moves nothing until it starts, and a cancelled one never does', async () => {
    const s = await setup();
    const res = await send('post', s.cookie, `/clients/${s.clientId}/covers`, {
      toUserId: s.other.id,
      startsOn: addDays(today(), 2),
      endsOn: addDays(today(), 3),
    }).expect(201);
    expect(res.body.status).toBe('PENDING');
    expect(await ownerOf(s.p.manual.id)).toBe(s.manager.id);
    await send(
      'post',
      s.cookie,
      `/clients/${s.clientId}/covers/${res.body.id}/cancel`,
    ).expect(200);
    await covers.processDue(day(2));
    expect(await ownerOf(s.p.manual.id)).toBe(s.manager.id);
    expect(
      await prisma.clientLeadCoverMove.count({
        where: { coverId: res.body.id },
      }),
    ).toBe(0);
  });
});
