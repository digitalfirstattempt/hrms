import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import {
  createTransport,
  type SendMailOptions,
  type Transporter,
} from 'nodemailer';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import {
  MAIL_TRANSPORT_FACTORY,
  type MailTransportFactory,
} from './../src/mail/mail.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

const MAIL_ENV = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_USER: 'accounts@example.test',
  SMTP_PASSWORD: 'e2e-secret-password',
  MAIL_FROM: 'Deepa Staffing <accounts@example.test>',
};

const randomPhone = () =>
  `9${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// T-1639: a confirmed joining emails the recruiter and the vendor, the client's Manager in CC.
describe('Joining confirmation email (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const sent: Record<string, unknown>[] = [];
  const savedEnv = new Map<string, string | undefined>();
  const vendorIds: string[] = [];

  const factory: MailTransportFactory = (): Transporter => {
    const json = createTransport({ jsonTransport: true });
    return {
      sendMail: async (message: SendMailOptions) => {
        const info = (await json.sendMail(message)) as unknown as {
          message: string;
        };
        sent.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
      close: () => undefined,
    } as unknown as Transporter;
  };

  /** `mappedTo`: the vendor's mapped recruiter (T-2045), another recruiter or the submission owner. */
  async function setup(withVendor: boolean, mappedTo?: 'other' | 'owner') {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const mapped =
      mappedTo === 'other'
        ? await createDeepa('RECRUITER', tl.id)
        : mappedTo === 'owner'
          ? recruiter
          : null;
    const client = await prisma.client.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Textiles ${randomUUID().slice(0, 8)}`,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const requirement = await prisma.requirement.create({
      data: {
        clientId: client.id,
        title: 'Telecaller',
        createdById: manager.id,
      },
      select: { id: true },
    });
    const vendorEmail = `vendor+${randomUUID()}@example.test`;
    const vendor = withVendor
      ? await prisma.vendor.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Deepa Partners ${randomUUID().slice(0, 8)}`,
            city: 'Pune',
            contactName: 'Deepa',
            contactPhone: randomPhone(),
            contactEmail: vendorEmail,
            ownerId: manager.id,
            createdById: manager.id,
            recruiterId: mapped?.id ?? null,
          },
          select: { id: true },
        })
      : null;
    if (vendor) vendorIds.push(vendor.id);
    const candidate = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa ${randomUUID().slice(0, 8)}`,
        phone: randomPhone(),
        ownerId: recruiter.id,
        ...(vendor && { vendorId: vendor.id, vendorConsentAt: new Date() }),
      },
      select: { id: true },
    });
    const submission = await prisma.submission.create({
      data: {
        candidateId: candidate.id,
        requirementId: requirement.id,
        ownerId: recruiter.id,
        stage: 'SELECTED',
        stageChanges: {
          create: { toStage: 'SELECTED', changedById: recruiter.id },
        },
      },
      select: { id: true },
    });
    await prisma.joining.create({
      data: {
        submissionId: submission.id,
        joiningDate: new Date('2030-01-15'),
        createdById: manager.id,
      },
    });
    return {
      manager,
      tl,
      recruiter,
      mapped,
      submissionId: submission.id,
      vendorEmail,
    };
  }

  const move = async (
    user: { id: string; email: string },
    id: string,
    stage: string,
  ) =>
    request(app.getHttpServer())
      .post(`/api/v1/submissions/${id}/move`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send({ stage });

  beforeAll(async () => {
    for (const key of Object.keys(MAIL_ENV))
      savedEnv.set(key, process.env[key]);
    Object.assign(process.env, MAIL_ENV);
    ({ app, prisma } = await bootApp({
      overrides: [{ provide: MAIL_TRANSPORT_FACTORY, useValue: factory }],
    }));
  });

  afterAll(async () => {
    const mine = { candidate: { ownerId: { in: userIds } } };
    await prisma.webhookDelivery.deleteMany({
      where: { integration: { createdById: { in: userIds } } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.vendorPayout.deleteMany({
      where: { vendorId: { in: vendorIds } },
    });
    await prisma.joiningEmail.deleteMany({ where: { submission: mine } });
    await prisma.joining.deleteMany({ where: { submission: mine } });
    await prisma.submissionStageChange.deleteMany({
      where: { submission: mine },
    });
    await prisma.submission.deleteMany({ where: mine });
    await prisma.candidate.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.vendor.deleteMany({ where: { id: { in: vendorIds } } });
    await prisma.requirement.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.client.deleteMany({ where: { managerId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('sends one mail to the recruiter and vendor with the reporting manager, not the client Manager, in CC', async () => {
    const { manager, tl, recruiter, submissionId, vendorEmail } =
      await setup(true);
    sent.length = 0;
    const res = await move(manager, submissionId, 'JOINED');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(sent).toHaveLength(1);
    const mail = sent[0] as {
      to: { address: string }[];
      cc: { address: string }[];
      subject: string;
    };
    expect(mail.to.map((a) => a.address).sort()).toEqual(
      [recruiter.email, vendorEmail].sort(),
    );
    expect(mail.cc.map((a) => a.address)).toEqual([tl.email]);
    expect(mail.subject).toMatch(/^Joining confirmed: Deepa /);
    const rows = await prisma.joiningEmail.findMany({
      where: { submissionId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'SENT',
      ccEmails: tl.email,
      error: null,
    });
  });

  it("also mails the vendor's mapped recruiter on a vendor-sourced joining (T-2045)", async () => {
    const { manager, tl, recruiter, mapped, submissionId, vendorEmail } =
      await setup(true, 'other');
    sent.length = 0;
    expect((await move(manager, submissionId, 'JOINED')).status).toBe(200);
    expect(sent).toHaveLength(1);
    const mail = sent[0] as {
      to: { address: string }[];
      cc: { address: string }[];
    };
    expect(mail.to.map((a) => a.address).sort()).toEqual(
      [recruiter.email, mapped!.email, vendorEmail].sort(),
    );
    expect(mail.cc.map((a) => a.address)).toEqual([tl.email]);
    const [row] = await prisma.joiningEmail.findMany({
      where: { submissionId },
    });
    expect(row.toEmails.split(', ')).toContain(mapped!.email);
  });

  it('mails the mapped recruiter once when they own the submission (T-2045)', async () => {
    const { manager, recruiter, submissionId, vendorEmail } = await setup(
      true,
      'owner',
    );
    sent.length = 0;
    expect((await move(manager, submissionId, 'JOINED')).status).toBe(200);
    expect(sent).toHaveLength(1);
    const mail = sent[0] as { to: { address: string }[] };
    expect(mail.to.map((a) => a.address).sort()).toEqual(
      [recruiter.email, vendorEmail].sort(),
    );
  });

  it('sends nothing for another stage, and only to the recruiter without a vendor', async () => {
    const { manager, recruiter, submissionId } = await setup(false);
    sent.length = 0;
    expect((await move(manager, submissionId, 'DROPPED')).status).toBe(200);
    expect(sent).toHaveLength(0);
    expect((await move(manager, submissionId, 'JOINED')).status).toBe(200);
    expect(sent).toHaveLength(1);
    const mail = sent[0] as { to: { address: string }[] };
    expect(mail.to.map((a) => a.address)).toEqual([recruiter.email]);
    expect((mail as unknown as { cc: unknown[] }).cc.length).toBeGreaterThan(0);
  });

  it('lists the send history under the submission scope (T-1728)', async () => {
    const { manager, recruiter, submissionId } = await setup(false);
    expect((await move(manager, submissionId, 'JOINED')).status).toBe(200);
    const get = async (user: { id: string; email: string }) =>
      request(app.getHttpServer())
        .get(`/api/v1/submissions/${submissionId}/joining-emails`)
        .set('Cookie', await sessionFor(user));
    const res = await get(manager);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0]).toMatchObject({
      status: 'SENT',
      toEmails: recruiter.email,
      error: null,
    });
    // A Recruiter of another team cannot read it: outside the scope is 404.
    const other = await createDeepa('RECRUITER');
    expect((await get(other)).status).toBe(404);
    // Accounts is not a pipeline role: 403.
    const accounts = await createDeepa('ACCOUNTS');
    expect((await get(accounts)).status).toBe(403);
  });
});
