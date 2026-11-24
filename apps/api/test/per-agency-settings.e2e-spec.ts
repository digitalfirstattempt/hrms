import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { COMPANY_STATUTORY } from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

type Staff = Record<Role, TestUser>;
type Cookies = Record<Role, string>;

const GSTIN_X = '27AAPFU0939F1ZV'; // Maharashtra
const GSTIN_Y = '29AAPFU0939F1ZR'; // Karnataka

function randomPhone(): string {
  return `7${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

// T-1500 (D-780 to D-782): the settings tables that used to be one set for the whole platform are one set per agency.
// Every write here is on two agencies made for this file, never the bootstrap one, which other files share while they run.
describe('Per-agency settings (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const agencyIds: string[] = [];
  const clientIds: string[] = [];
  let x: Staff;
  let y: Staff;
  let xAgencyId: string;
  let yAgencyId: string;
  let cx: Cookies;
  let cy: Cookies;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'put' | 'post' | 'patch' | 'delete',
    cookie: string,
    path: string,
    body: object = {},
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  async function staffOf(agencyId: string): Promise<Staff> {
    const extra = { agencyId };
    const boss = await createDeepa('BOSS', null, extra);
    const manager = await createDeepa('MANAGER', boss.id, extra);
    const tl = await createDeepa('TL', manager.id, extra);
    const recruiter = await createDeepa('RECRUITER', tl.id, extra);
    const accounts = await createDeepa('ACCOUNTS', manager.id, extra);
    return {
      BOSS: boss,
      MANAGER: manager,
      TL: tl,
      RECRUITER: recruiter,
      ACCOUNTS: accounts,
    };
  }

  async function cookiesOf(staff: Staff): Promise<Cookies> {
    return {
      BOSS: await sessionFor(staff.BOSS),
      MANAGER: await sessionFor(staff.MANAGER),
      TL: await sessionFor(staff.TL),
      RECRUITER: await sessionFor(staff.RECRUITER),
      ACCOUNTS: await sessionFor(staff.ACCOUNTS),
    };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    const a = await prisma.agency.create({
      data: { name: 'Deepa Staffing X' },
      select: { id: true },
    });
    const b = await prisma.agency.create({
      data: { name: 'Deepa Staffing Y' },
      select: { id: true },
    });
    xAgencyId = a.id;
    yAgencyId = b.id;
    agencyIds.push(a.id, b.id);
    x = await staffOf(xAgencyId);
    y = await staffOf(yAgencyId);
    cx = await cookiesOf(x);
    cy = await cookiesOf(y);
  });

  afterAll(async () => {
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceNote.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.invoiceSeries.deleteMany({
      where: { agencyId: { in: agencyIds } },
    });
    const submissions = { requirement: { clientId: { in: clientIds } } };
    await prisma.joining.deleteMany({ where: { submission: submissions } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: submissions },
    });
    await prisma.submission.deleteMany({ where: submissions });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.requirement.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientContact.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    const byUser = { changedById: { in: userIds } };
    await prisma.appSettingChange.deleteMany({ where: byUser });
    await prisma.companySettingsChange.deleteMany({ where: byUser });
    await prisma.leavePolicyChange.deleteMany({ where: byUser });
    await prisma.deductionComponentChange.deleteMany({ where: byUser });
    await prisma.earningComponentChange.deleteMany({ where: byUser });
    await prisma.employerContributionComponentChange.deleteMany({
      where: byUser,
    });
    await prisma.permissionChange.deleteMany({ where: byUser });
    await prisma.retentionPolicyChange.deleteMany({ where: byUser });
    await prisma.incentiveRuleChange.deleteMany({ where: byUser });
    await prisma.dataExportEvent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    const own = { agencyId: { in: agencyIds } };
    await prisma.appSetting.deleteMany({ where: own });
    await prisma.companySettings.deleteMany({ where: own });
    await prisma.leaveType.deleteMany({ where: own });
    await prisma.holiday.deleteMany({ where: own });
    await prisma.leavePolicy.deleteMany({ where: own });
    await prisma.deductionComponent.deleteMany({ where: own });
    await prisma.earningComponent.deleteMany({ where: own });
    await prisma.employerContributionComponent.deleteMany({ where: own });
    await prisma.rejectionReason.deleteMany({ where: own });
    await prisma.candidateField.deleteMany({ where: own });
    await prisma.permissionOverride.deleteMany({ where: own });
    await prisma.pipelineStageRule.deleteMany({ where: own });
    await prisma.retentionRun.deleteMany({ where: own });
    await prisma.retentionPolicy.deleteMany({ where: own });
    await prisma.scheduledReport.deleteMany({ where: own });
    await prisma.incentiveRuleSlab.deleteMany({ where: { rule: own } });
    await prisma.incentiveRule.deleteMany({ where: own });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
    await app.close();
  });

  describe('the Owner settings (app_settings)', () => {
    const value = async (cookie: string, key: string) => {
      const res = await get(cookie, '/settings/app');
      expect(res.status).toBe(200);
      return (res.body as { key: string; value: unknown }[]).find(
        (s) => s.key === key,
      )?.value;
    };

    it('starts on the shipped default and changes for one agency only', async () => {
      expect(await value(cx.BOSS, 'invoices.numberPrefix')).toBe('FA');
      expect(await value(cy.BOSS, 'invoices.numberPrefix')).toBe('FA');
      const set = await send(
        'put',
        cx.BOSS,
        '/settings/app/invoices.numberPrefix',
        {
          value: 'XPX',
        },
      );
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(await value(cx.BOSS, 'invoices.numberPrefix')).toBe('XPX');
      expect(await value(cy.BOSS, 'invoices.numberPrefix')).toBe('FA');
      const other = await send(
        'put',
        cy.BOSS,
        '/settings/app/invoices.numberPrefix',
        {
          value: 'YPY',
        },
      );
      expect(other.status).toBe(200);
      expect(await value(cx.BOSS, 'invoices.numberPrefix')).toBe('XPX');
      expect(await value(cy.BOSS, 'invoices.numberPrefix')).toBe('YPY');
    });

    it('keeps the staffing invoice prefix per agency and refuses it equal to the placement prefix (T-2336)', async () => {
      expect(await value(cx.BOSS, 'invoices.staffingNumberPrefix')).toBe('SI');
      const set = await send(
        'put',
        cx.BOSS,
        '/settings/app/invoices.staffingNumberPrefix',
        { value: 'XSI' },
      );
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(await value(cx.BOSS, 'invoices.staffingNumberPrefix')).toBe('XSI');
      expect(await value(cy.BOSS, 'invoices.staffingNumberPrefix')).toBe('SI');
      const same = await send(
        'put',
        cx.BOSS,
        '/settings/app/invoices.staffingNumberPrefix',
        { value: 'XPX' },
      );
      expect(same.status).toBe(400);
    });

    it('is read per agency by the code that uses it (the clients contract alert)', async () => {
      await send('put', cx.BOSS, '/settings/app/clients.contractAlertDays', {
        value: 7,
      }).expect(200);
      await send('put', cy.BOSS, '/settings/app/clients.contractAlertDays', {
        value: 90,
      }).expect(200);
      const endsInThirtyDays = async (agencyId: string, staff: Staff) => {
        const client = await prisma.client.create({
          data: {
            approvalStatus: 'APPROVED',
            agencyId,
            name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
            managerId: staff.MANAGER.id,
            createdById: staff.BOSS.id,
            contractEndsOn: toDbDate(addDays(indiaDay(new Date()), 30)),
          },
          select: { id: true },
        });
        clientIds.push(client.id);
        return client.id;
      };
      const inX = await endsInThirtyDays(xAgencyId, x);
      const inY = await endsInThirtyDays(yAgencyId, y);
      const a = await get(cx.BOSS, `/clients/${inX}`);
      const b = await get(cy.BOSS, `/clients/${inY}`);
      // Thirty days out is outside X's 7-day window and inside Y's 90-day one.
      expect(
        (a.body as { contractEndsInDays: number | null }).contractEndsInDays,
      ).toBeNull();
      expect(
        (b.body as { contractEndsInDays: number | null }).contractEndsInDays,
      ).toBe(30);
    });
  });

  describe('the company statutory details and the invoice numbers', () => {
    const put = (cookie: string, gstin: string, state: string) =>
      send('put', cookie, '/company-settings', {
        gstin,
        state,
        ...COMPANY_STATUTORY,
      });

    it('each agency has its own GSTIN row, the other reads none of it', async () => {
      const before = await get(cy.BOSS, '/company-settings');
      expect(before.status).toBe(200);
      expect((before.body as { gstin: unknown }).gstin).toBeNull();
      expect((await put(cx.BOSS, GSTIN_X, 'Maharashtra')).status).toBe(200);
      expect(
        ((await get(cy.BOSS, '/company-settings')).body as { gstin: unknown })
          .gstin,
      ).toBeNull();
      expect((await put(cy.BOSS, GSTIN_Y, 'Karnataka')).status).toBe(200);
      expect(
        ((await get(cx.BOSS, '/company-settings')).body as { gstin: string })
          .gstin,
      ).toBe(GSTIN_X);
      expect(
        ((await get(cy.BOSS, '/company-settings')).body as { gstin: string })
          .gstin,
      ).toBe(GSTIN_Y);
    });

    async function raiseIn(
      agencyId: string,
      staff: Staff,
      cookie: string,
    ): Promise<{ number: string }> {
      const client = await prisma.client.create({
        data: {
          approvalStatus: 'APPROVED',
          agencyId,
          name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
          gstin: '27BBBBB1111B1Z5',
          address: '7 Sample Lane, Pune, Maharashtra 411002',
          feePaise: 3_600_000,
          billingDays: 0,
          managerId: staff.MANAGER.id,
          createdById: staff.BOSS.id,
        },
        select: { id: true },
      });
      clientIds.push(client.id);
      const candidate = await prisma.candidate.create({
        data: {
          agencyId,
          name: `Deepa Candidate ${randomUUID().slice(0, 8)}`,
          phone: randomPhone(),
          ownerId: staff.RECRUITER.id,
        },
        select: { id: true },
      });
      const requirement = await prisma.requirement.create({
        data: {
          clientId: client.id,
          title: `Telecaller ${randomUUID().slice(0, 8)}`,
          createdById: staff.MANAGER.id,
        },
        select: { id: true },
      });
      const submission = await prisma.submission.create({
        data: {
          candidateId: candidate.id,
          requirementId: requirement.id,
          ownerId: staff.RECRUITER.id,
          stage: 'JOINED',
        },
        select: { id: true },
      });
      const joining = await prisma.joining.create({
        data: {
          submissionId: submission.id,
          joiningDate: toDbDate(addDays(indiaDay(new Date()), -5)),
          createdById: staff.MANAGER.id,
        },
        select: { id: true },
      });
      const res = await send('post', cookie, '/invoices', {
        clientId: client.id,
        joiningIds: [joining.id],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body as { number: string };
    }

    it('numbers each agency from 1 with its own prefix and its own series', async () => {
      const first = await raiseIn(xAgencyId, x, cx.ACCOUNTS);
      const second = await raiseIn(yAgencyId, y, cy.ACCOUNTS);
      expect(first.number).toMatch(/^XPX\/\d{2}-\d{2}\/0001$/);
      expect(second.number).toMatch(/^YPY\/\d{2}-\d{2}\/0001$/);
      const next = await raiseIn(xAgencyId, x, cx.ACCOUNTS);
      expect(next.number).toMatch(/^XPX\/\d{2}-\d{2}\/0002$/);
      const preview = (await get(cy.BOSS, '/company-settings')).body as {
        nextInvoiceNumber: string;
      };
      expect(preview.nextInvoiceNumber).toMatch(/^YPY\/\d{2}-\d{2}\/0002$/);
    });
  });

  describe('leave types, holidays and the weekly offs', () => {
    it('lists, creates and changes inside the agency', async () => {
      const day = '2031-01-26';
      const typeX = await send('post', cx.BOSS, '/leave-policy/types', {
        name: 'Casual X',
        paid: true,
      });
      expect(typeX.status, JSON.stringify(typeX.body)).toBe(201);
      const typeY = await send('post', cy.BOSS, '/leave-policy/types', {
        name: 'Casual X',
        paid: false,
      });
      // The same name is free in the other agency.
      expect(typeY.status, JSON.stringify(typeY.body)).toBe(201);
      const listX = (await get(cx.BOSS, '/leave-policy/types?pageSize=100'))
        .body as { items: { id: string; paid: boolean }[] };
      expect(listX.items.map((t) => t.id)).toEqual([
        (typeX.body as { id: string }).id,
      ]);
      expect(listX.items[0].paid).toBe(true);
      const foreign = await send(
        'patch',
        cy.BOSS,
        `/leave-policy/types/${(typeX.body as { id: string }).id}`,
        { active: false },
      );
      expect(foreign.status).toBe(404);

      await send('post', cx.BOSS, '/leave-policy/holidays', {
        date: day,
        name: 'Republic Day X',
      }).expect(201);
      await send('post', cy.BOSS, '/leave-policy/holidays', {
        date: day,
        name: 'Republic Day Y',
      }).expect(201);
      const holidaysY = (await get(cy.BOSS, '/leave-policy/holidays')).body as {
        items: { id: string; name: string }[];
      };
      expect(holidaysY.items.map((h) => h.name)).toEqual(['Republic Day Y']);
      const gone = await send(
        'delete',
        cx.BOSS,
        `/leave-policy/holidays/${holidaysY.items[0].id}`,
      );
      expect(gone.status).toBe(404);

      await send('put', cx.BOSS, '/leave-policy/weekly-offs', {
        days: [0, 6],
      }).expect(200);
      const offsY = (await get(cy.BOSS, '/leave-policy/weekly-offs')).body as {
        days: number[];
      };
      expect(offsY.days).toEqual([0]);
      const offsX = (await get(cx.BOSS, '/leave-policy/weekly-offs')).body as {
        days: number[];
      };
      expect(offsX.days).toEqual([0, 6]);
      const log = (await get(cy.BOSS, '/leave-policy/changes?pageSize=100'))
        .body as { items: { label: string }[] };
      expect(log.items.some((c) => c.label.includes('Republic Day X'))).toBe(
        false,
      );
    });
  });

  describe('salary components', () => {
    it('keeps a deduction per agency, with the same name allowed in both', async () => {
      const body = {
        name: 'Professional tax',
        kind: 'FLAT_PAISE',
        value: 20_000,
      };
      const a = await send('post', cx.BOSS, '/deduction-components', body);
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      const b = await send('post', cy.BOSS, '/deduction-components', {
        ...body,
        value: 30_000,
      });
      expect(b.status, JSON.stringify(b.body)).toBe(201);
      const listY = (await get(cy.BOSS, '/deduction-components')).body as {
        items: { value: number }[];
      };
      expect(listY.items.map((c) => c.value)).toEqual([30_000]);
      const touch = await send(
        'patch',
        cy.BOSS,
        `/deduction-components/${(a.body as { id: string }).id}`,
        { value: 1 },
      );
      expect(touch.status).toBe(404);
      const log = (await get(cy.BOSS, '/deduction-components/changes'))
        .body as {
        total: number;
      };
      expect(log.total).toBe(1);
    });

    it('keeps earnings and employer contributions per agency too', async () => {
      await send('post', cx.BOSS, '/earning-components', {
        name: 'Conveyance',
        kind: 'FLAT_PAISE',
        value: 100_000,
      }).expect(201);
      const earningsY = (await get(cy.BOSS, '/earning-components')).body as {
        total: number;
      };
      expect(earningsY.total).toBe(0);
      const contributionsY = (
        await get(cy.BOSS, '/employer-contribution-components')
      ).body as { total: number };
      expect(contributionsY.total).toBe(0);
    });

    // T-1622 (D-804): a change log row stays in the agency that made it, even when its author later moves.
    // A row written before the migration keeps the author's agency at the time of the migration (see the migration note).
    it("keeps a moved person's old changes in the agency that made them", async () => {
      const mover = await createDeepa('BOSS', null, { agencyId: xAgencyId });
      const cookie = await sessionFor(mover);
      await send('post', cookie, '/earning-components', {
        name: 'Moved Allowance',
        kind: 'FLAT_PAISE',
        value: 50_000,
      }).expect(201);
      await send('post', cookie, '/deduction-components', {
        name: 'Moved Deduction',
        kind: 'FLAT_PAISE',
        value: 50_000,
      }).expect(201);
      await send('post', cookie, '/employer-contribution-components', {
        name: 'Moved Contribution',
        kind: 'FLAT_PAISE',
        value: 50_000,
      }).expect(201);
      const paths = [
        '/earning-components/changes',
        '/deduction-components/changes',
        '/employer-contribution-components/changes',
      ];
      const authors = async (c: string, path: string) =>
        (
          (await get(c, path)).body as {
            items: { changedBy: { id: string } }[];
          }
        ).items.map((i) => i.changedBy.id);
      for (const path of paths) {
        expect(await authors(cx.BOSS, path)).toContain(mover.id);
      }
      await prisma.user.update({
        where: { id: mover.id },
        data: { agencyId: yAgencyId },
      });
      for (const path of paths) {
        expect(await authors(cx.BOSS, path)).toContain(mover.id);
        expect(await authors(cy.BOSS, path)).not.toContain(mover.id);
      }
    });
  });

  describe('rejection reasons and candidate fields', () => {
    it('are two catalogs', async () => {
      const reason = await send('post', cx.BOSS, '/rejection-reasons', {
        label: 'Salary mismatch',
        vendorFeedback: 'The pay does not fit the role right now.',
      });
      expect(reason.status, JSON.stringify(reason.body)).toBe(201);
      await send('post', cy.BOSS, '/rejection-reasons', {
        label: 'Salary mismatch',
        vendorFeedback: 'Different wording.',
      }).expect(201);
      const listY = (await get(cy.RECRUITER, '/rejection-reasons')).body as {
        items: { vendorFeedback: string }[];
      };
      expect(listY.items.map((r) => r.vendorFeedback)).toEqual([
        'Different wording.',
      ]);
      const foreign = await send(
        'post',
        cy.BOSS,
        `/rejection-reasons/${(reason.body as { id: string }).id}/archive`,
      );
      expect(foreign.status).toBe(404);

      await send('post', cx.BOSS, '/candidate-fields', {
        label: 'Languages',
        type: 'TEXT',
      }).expect(201);
      const fieldsY = (await get(cy.RECRUITER, '/candidate-fields')).body as {
        total: number;
      };
      expect(fieldsY.total).toBe(0);
      await send('post', cy.BOSS, '/candidate-fields', {
        label: 'Languages',
        type: 'TEXT',
      }).expect(201);
    });
  });

  describe('permission overrides', () => {
    const allowed = async (cookie: string) => {
      const res = await get(cookie, '/permissions/me');
      expect(res.status).toBe(200);
      return (
        res.body as {
          items: { module: string; action: string; allowed: boolean }[];
        }
      ).items.find((p) => p.module === 'clients' && p.action === 'create')
        ?.allowed;
    };

    it('an override in one agency never reaches the other', async () => {
      expect(await allowed(cx.MANAGER)).toBe(true);
      expect(await allowed(cy.MANAGER)).toBe(true);
      const set = await send('put', cx.BOSS, '/permissions', {
        role: 'MANAGER',
        module: 'clients',
        action: 'create',
        effect: 'DENY',
      });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(await allowed(cx.MANAGER)).toBe(false);
      expect(await allowed(cy.MANAGER)).toBe(true);
      const listY = (await get(cy.BOSS, '/permissions')).body as {
        total: number;
      };
      expect(listY.total).toBe(0);
      const changesY = (await get(cy.BOSS, '/permissions/changes')).body as {
        total: number;
      };
      expect(changesY.total).toBe(0);
      expect(
        ((await get(cx.BOSS, '/permissions')).body as { total: number }).total,
      ).toBe(1);
    });

    it('the Owner of one agency cannot set a rule for a person of another', async () => {
      const res = await send('put', cx.BOSS, '/permissions', {
        userId: y.TL.id,
        module: 'clients',
        action: 'view',
        effect: 'DENY',
      });
      expect(res.status).toBe(404);
      expect(
        await prisma.permissionOverride.count({ where: { userId: y.TL.id } }),
      ).toBe(0);
    });
  });

  describe('pipeline rules', () => {
    it('renames a stage for one agency only', async () => {
      const rule = {
        label: 'Sent to client',
        enabled: true,
        allowedFrom: [],
        requiredChecks: ['NOTE'],
      };
      const set = await send(
        'put',
        cx.BOSS,
        '/pipeline-config/CV_SUBMITTED',
        rule,
      );
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      const row = (agency: Cookies) =>
        get(agency.RECRUITER, '/pipeline-config').then((res) =>
          (
            res.body as {
              items: {
                stage: string;
                label: string | null;
                requiredChecks: string[];
              }[];
            }
          ).items.find((r) => r.stage === 'CV_SUBMITTED'),
        );
      expect((await row(cx))?.requiredChecks).toEqual(['NOTE']);
      const other = await row(cy);
      expect(other?.requiredChecks).toEqual([]);
      expect(other?.label ?? null).not.toBe('Sent to client');
      // The same name is free in the other agency.
      await send('put', cy.BOSS, '/pipeline-config/CV_SUBMITTED', rule).expect(
        200,
      );
    });
  });

  describe('retention', () => {
    it('keeps a policy and a history per agency', async () => {
      await send('put', cx.BOSS, '/retention/policies/LOGIN_RECORDS', {
        days: 60,
      }).expect(200);
      const days = async (cookie: string) =>
        (
          (await get(cookie, '/retention/policies')).body as {
            dataClass: string;
            days: number;
          }[]
        ).find((p) => p.dataClass === 'LOGIN_RECORDS')?.days;
      expect(await days(cx.BOSS)).toBe(60);
      expect(await days(cy.BOSS)).not.toBe(60);
      const purged = await send('post', cx.BOSS, '/retention/purge');
      expect(purged.status).toBe(200);
      const runsX = (await get(cx.BOSS, '/retention/runs')).body as {
        total: number;
      };
      const runsY = (await get(cy.BOSS, '/retention/runs')).body as {
        total: number;
      };
      expect(runsX.total).toBeGreaterThan(0);
      expect(runsY.total).toBe(0);
    });
  });

  describe('incentive rules and scheduled reports', () => {
    it('lists only the agency’s own incentive rules', async () => {
      const made = await send('post', cx.BOSS, '/incentive-rules', {
        name: 'Deepa X flat',
        roleScope: 'RECRUITER',
        kind: 'PER_JOINING',
        amountPaise: 100_000,
        activeFrom: indiaDay(new Date()).slice(0, 7),
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      for (const cookie of [cy.BOSS, cy.MANAGER]) {
        const res = await get(cookie, '/incentive-rules');
        expect(res.status).toBe(200);
        expect((res.body as { total: number }).total).toBe(0);
      }
      expect(
        ((await get(cx.MANAGER, '/incentive-rules')).body as { total: number })
          .total,
      ).toBe(1);
    });

    it('offers an Owner only people of the agency as recipients', async () => {
      const res = await get(
        cx.BOSS,
        '/scheduled-reports/recipients?pageSize=100',
      );
      expect(res.status).toBe(200);
      const ids = (res.body as { items: { id: string }[] }).items.map(
        (p) => p.id,
      );
      expect(ids).toContain(x.TL.id);
      expect(ids).not.toContain(y.TL.id);
      const refused = await send('post', cx.BOSS, '/scheduled-reports', {
        kind: 'CLIENT',
        frequency: 'WEEKLY',
        weekday: 1,
        time: '09:00',
        recipientIds: [y.BOSS.id],
      });
      expect(refused.status).toBe(400);
    });
  });

  describe('backups and exports', () => {
    it('a backup copies every agency, so only the platform operator takes it', async () => {
      expect((await get(cx.BOSS, '/data-recovery/backups')).status).toBe(403);
      expect(
        (await send('post', cx.BOSS, '/data-recovery/backups')).status,
      ).toBe(403);
      expect((await get(cx.BOSS, '/data-recovery/restore-tests')).status).toBe(
        403,
      );
    });

    it('the export history shows only the agency’s own exports', async () => {
      await prisma.dataExportEvent.create({
        data: {
          dataset: 'CANDIDATES',
          fromDay: toDbDate('2026-01-01'),
          toDay: toDbDate('2026-01-31'),
          rowCount: 1,
          createdById: y.BOSS.id,
        },
      });
      const res = await get(cx.BOSS, '/data-recovery/exports');
      expect(res.status).toBe(200);
      expect((res.body as { total: number }).total).toBe(0);
      expect(
        (
          (await get(cy.BOSS, '/data-recovery/exports')).body as {
            total: number;
          }
        ).total,
      ).toBe(1);
    });
  });
});
