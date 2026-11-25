import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import {
  announcementScope,
  attendancePeopleScope,
  attendanceScope,
  billableJoiningScope,
  billableSubmissionScope,
  candidateScope,
  clientContactScope,
  clientScope,
  dailyFeedbackScope,
  expenseScope,
  interviewScope,
  invoiceClientScope,
  invoiceClientSql,
  invoiceScope,
  joiningScope,
  leadScope,
  leaveScope,
  meetingScope,
  offerLetterScope,
  paymentScope,
  receiptScope,
  payslipScope,
  peopleScope,
  requirementScope,
  rewardScope,
  stageChangeScope,
  stageRequestScope,
  submissionScope,
  taskScope,
  userEditScope,
  vendorCandidateScope,
  vendorRequirementScope,
  scheduledReportScope,
  vendorPayoutScope,
  incentiveRuleScope,
  incentiveScope,
  vendorScope,
  vendorScopeSql,
} from './../src/common/data-scope.js';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { invoiceNumbering } from './invoice-fixture.js';
import {
  COMPANY_GSTIN,
  COMPANY_STATE,
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  createPaymentRow,
  sessionFor,
  userIds,
  leaveFields,
  deleteHelperInvoices,
} from './helpers.js';

/** A random Indian mobile number in its stored form (10 digits). */
function randomPhone(): string {
  return `8${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
}

/** What a call answers: success (200 or 201), 403 (route `@Roles`) or 404 (outside the scope). */
type Exp = 'OK' | 403 | 404;
/** One entry per role, in `ROLE_ORDER`: Owner, Manager, Team Lead, Recruiter, Accounts. */
type Row = readonly [Exp, Exp, Exp, Exp, Exp];
/** The ids a role sees in a list (labels of fixture rows), 403 when `@Roles` keeps it out, or 'ANY' when only the 200 is checked. */
type Visible = readonly string[] | 403 | 'ANY';
type ListRow = readonly [Visible, Visible, Visible, Visible, Visible];

const ROLE_ORDER = [
  'BOSS',
  'MANAGER',
  'TL',
  'RECRUITER',
  'ACCOUNTS',
] as const satisfies readonly Role[];

const NO = 403;
const OK = 'OK';

// T-024: every role against every scoped model, read and write, through the HTTP routes, then
// every builder of `common/data-scope.ts` directly (including the ones with no route).
describe('Data scope role matrix (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const TAG = randomUUID().slice(0, 8);
  const DAY = '2001-02-03';
  const MONTH = '2001-02';
  const DAY_DATE = new Date(`${DAY}T00:00:00.000Z`);

  const http = () => request(app.getHttpServer());

  function get(cookie: string, path: string) {
    return http().get(`/api/v1${path}`).set('Cookie', cookie);
  }

  function post(cookie: string, path: string, body: object = {}) {
    return http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  function put(cookie: string, path: string, body: object) {
    return http()
      .put(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  function patch(cookie: string, path: string, body: object) {
    return http()
      .patch(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  // ---- fixtures -------------------------------------------------------------------------------

  type UserKey =
    | 'boss'
    | 'mgrA'
    | 'mgrB'
    | 'tlA'
    | 'tlB'
    | 'tlNoLine'
    | 'recA'
    | 'recB'
    | 'recNoTl'
    | 'acc';
  const USER_KEYS: readonly UserKey[] = [
    'boss',
    'mgrA',
    'mgrB',
    'tlA',
    'tlB',
    'tlNoLine',
    'recA',
    'recB',
    'recNoTl',
    'acc',
  ];

  type SessionLike = {
    id: string;
    role: Role;
    reportsToId: string | null;
    agencyId: string;
  };
  let users: Record<UserKey, SessionLike>;
  /** The caller for each role in the HTTP matrix: the Owner, Manager A, TL A, recruiter A, Accounts. */
  let actor: Record<Role, UserKey>;
  let cookies: Record<Role, string>;
  let mgrBCookie: string;

  /** Fixture ids by label, per model. Labels: A is inside Manager A's chain, B outside. */
  let fx: Record<string, string> = {};
  let fixtureIdsOf: (prefix: string) => string[];

  /** Rows the writes in the matrix change, so the cleanup and the resets can find them. */
  const created = {
    leaveIds: [] as string[],
    submissionIds: [] as string[],
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());

    const boss = await createDeepa('BOSS');
    const mgrA = await createDeepa('MANAGER', boss.id);
    const mgrB = await createDeepa('MANAGER', boss.id);
    const tlA = await createDeepa('TL', mgrA.id);
    const tlB = await createDeepa('TL', mgrB.id);
    const tlNoLine = await createDeepa('TL', null);
    const recA = await createDeepa('RECRUITER', tlA.id);
    const recB = await createDeepa('RECRUITER', tlB.id);
    const recNoTl = await createDeepa('RECRUITER', null);
    const acc = await createDeepa('ACCOUNTS', mgrA.id);
    const byKey: Record<UserKey, TestUser> = {
      boss,
      mgrA,
      mgrB,
      tlA,
      tlB,
      tlNoLine,
      recA,
      recB,
      recNoTl,
      acc,
    };
    const lines: Record<UserKey, string | null> = {
      boss: null,
      mgrA: boss.id,
      mgrB: boss.id,
      tlA: mgrA.id,
      tlB: mgrB.id,
      tlNoLine: null,
      recA: tlA.id,
      recB: tlB.id,
      recNoTl: null,
      acc: mgrA.id,
    };
    users = Object.fromEntries(
      USER_KEYS.map((k) => [
        k,
        {
          id: byKey[k].id,
          role: byKey[k].role,
          reportsToId: lines[k],
          agencyId: byKey[k].agencyId,
        },
      ]),
    ) as Record<UserKey, SessionLike>;
    actor = {
      BOSS: 'boss',
      MANAGER: 'mgrA',
      TL: 'tlA',
      RECRUITER: 'recA',
      ACCOUNTS: 'acc',
    };
    cookies = Object.fromEntries(
      await Promise.all(
        ROLE_ORDER.map(
          async (role) => [role, await sessionFor(byKey[actor[role]])] as const,
        ),
      ),
    ) as Record<Role, string>;
    mgrBCookie = await sessionFor(mgrB);

    const f = fx;

    // Clients and contacts: A is Manager A's, B is Manager B's.
    const clientA = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa client A ${TAG}`,
        managerId: mgrA.id,
        createdById: boss.id,
      },
    });
    const clientB = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa client B ${TAG}`,
        managerId: mgrB.id,
        createdById: boss.id,
      },
    });
    f.clientA = clientA.id;
    f.clientB = clientB.id;
    f.contactA = (
      await prisma.clientContact.create({
        data: { clientId: clientA.id, name: `Deepa contact A ${TAG}` },
      })
    ).id;
    f.contactB = (
      await prisma.clientContact.create({
        data: { clientId: clientB.id, name: `Deepa contact B ${TAG}` },
      })
    ).id;

    // Requirements, assigned to the A and B recruiters.
    const reqA = await prisma.requirement.create({
      data: {
        clientId: clientA.id,
        title: `Deepa requirement A ${TAG}`,
        createdById: mgrA.id,
        assignments: {
          create: { userId: recA.id, assignedById: mgrA.id },
        },
      },
    });
    const reqB = await prisma.requirement.create({
      data: {
        clientId: clientB.id,
        title: `Deepa requirement B ${TAG}`,
        createdById: mgrB.id,
        assignments: {
          create: { userId: recB.id, assignedById: mgrB.id },
        },
      },
    });
    f.reqA = reqA.id;
    f.reqB = reqB.id;

    // Candidates and submissions. candM is Manager A's own, with no submission.
    const candA = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa candidate A ${TAG}`,
        phone: randomPhone(),
        ownerId: recA.id,
      },
    });
    const candB = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa candidate B ${TAG}`,
        phone: randomPhone(),
        ownerId: recB.id,
      },
    });
    const candM = await prisma.candidate.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa candidate M ${TAG}`,
        phone: randomPhone(),
        ownerId: mgrA.id,
      },
    });
    f.candA = candA.id;
    f.candB = candB.id;
    f.candM = candM.id;
    const subA = await prisma.submission.create({
      data: { candidateId: candA.id, requirementId: reqA.id, ownerId: recA.id },
    });
    const subB = await prisma.submission.create({
      data: { candidateId: candB.id, requirementId: reqB.id, ownerId: recB.id },
    });
    f.subA = subA.id;
    f.subB = subB.id;
    created.submissionIds.push(subA.id, subB.id);

    // Interviews, joinings and stage-change log rows hang off the submissions.
    f.interviewA = (
      await prisma.interview.create({
        data: {
          submissionId: subA.id,
          scheduledAt: new Date('2099-01-01T05:00:00.000Z'),
          createdById: recA.id,
        },
      })
    ).id;
    f.interviewB = (
      await prisma.interview.create({
        data: {
          submissionId: subB.id,
          scheduledAt: new Date('2099-01-01T05:00:00.000Z'),
          createdById: recB.id,
        },
      })
    ).id;
    f.joiningA = (
      await prisma.joining.create({
        data: {
          submissionId: subA.id,
          joiningDate: DAY_DATE,
          createdById: recA.id,
        },
      })
    ).id;
    f.joiningB = (
      await prisma.joining.create({
        data: {
          submissionId: subB.id,
          joiningDate: DAY_DATE,
          createdById: recB.id,
        },
      })
    ).id;
    const letter = (submissionId: string, createdById: string) =>
      prisma.offerLetter.create({
        data: {
          submissionId,
          version: 1,
          joiningDate: DAY_DATE,
          designation: 'Analyst',
          annualCtcPaise: 60000000,
          body: 'Dear {{candidateName}}',
          candidateName: 'Deepa',
          clientName: 'Deepa Textiles',
          jobTitle: 'Analyst',
          createdById,
        },
        select: { id: true },
      });
    f.offerLetterA = (await letter(subA.id, recA.id)).id;
    f.offerLetterB = (await letter(subB.id, recB.id)).id;
    f.stageA = (
      await prisma.submissionStageChange.create({
        data: {
          submissionId: subA.id,
          toStage: 'INTERESTED',
          changedById: recA.id,
        },
      })
    ).id;
    f.stageB = (
      await prisma.submissionStageChange.create({
        data: {
          submissionId: subB.id,
          toStage: 'INTERESTED',
          changedById: recB.id,
        },
      })
    ).id;

    f.stageRequestA = (
      await prisma.stageChangeRequest.create({
        data: {
          submissionId: subA.id,
          requestedById: recA.id,
          fromStage: 'INTERESTED',
          toStage: 'SELECTED',
        },
      })
    ).id;
    f.stageRequestB = (
      await prisma.stageChangeRequest.create({
        data: {
          submissionId: subB.id,
          requestedById: recB.id,
          fromStage: 'INTERESTED',
          toStage: 'SELECTED',
        },
      })
    ).id;

    // Invoices (T-501): A bills Manager A's client for joining A, B Manager B's for joining B.
    await ensureCompanySettings(prisma);
    const invoiceFor = async (
      client: { id: string; name: string },
      joiningId: string,
    ) =>
      (
        await prisma.invoice.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            ...invoiceNumbering(DAY_DATE),
            clientId: client.id,
            clientName: client.name,
            clientGstin: '27BBBBB1111B1Z5',
            companyGstin: COMPANY_GSTIN,
            interState: false,
            invoiceDate: DAY_DATE,
            dueDate: DAY_DATE,
            subtotalPaise: 100,
            gstRatePercent: 18,
            cgstPaise: 9,
            sgstPaise: 9,
            igstPaise: 0,
            totalPaise: 118,
            createdById: boss.id,
            lines: {
              create: {
                joiningId,
                candidateName: 'Deepa',
                requirementTitle: 'Deepa',
                joiningDate: DAY_DATE,
                feePaise: 100,
              },
            },
          },
        })
      ).id;
    f.invoiceA = await invoiceFor(clientA, f.joiningA);
    f.invoiceB = await invoiceFor(clientB, f.joiningB);

    // Payments (T-502): one on each client's own invoice (no lines needed), with the invoice's
    // settled amount in step, so reversing one stays inside its CHECK.
    const paymentFor = async (
      client: { id: string; name: string },
      createdById: string,
    ) => {
      const invoice = await prisma.invoice.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          ...invoiceNumbering(DAY_DATE),
          clientId: client.id,
          clientName: client.name,
          clientGstin: '27BBBBB1111B1Z5',
          companyGstin: COMPANY_GSTIN,
          interState: false,
          invoiceDate: DAY_DATE,
          dueDate: DAY_DATE,
          subtotalPaise: 100,
          gstRatePercent: 18,
          cgstPaise: 9,
          sgstPaise: 9,
          igstPaise: 0,
          totalPaise: 118,
          settledPaise: 10,
          createdById,
        },
      });
      return (
        await createPaymentRow(prisma, {
          data: {
            invoiceId: invoice.id,
            amountPaise: 10,
            receivedOn: DAY_DATE,
            method: 'CASH',
            reference: `Deepa ${TAG}`,
            recordedById: createdById,
          },
        })
      ).id;
    };
    f.paymentA = await paymentFor(clientA, boss.id);
    f.paymentB = await paymentFor(clientB, boss.id);
    for (const [key, payment] of [
      ['receiptA', f.paymentA],
      ['receiptB', f.paymentB],
    ] as const) {
      f[key] = (
        await prisma.payment.findUniqueOrThrow({
          where: { id: payment },
          select: { receiptId: true },
        })
      ).receiptId;
    }

    // Leads: A is a TL A lead, B a Manager B lead.
    f.leadA = (
      await prisma.lead.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa lead A ${TAG}`,
          phone: randomPhone(),
          source: 'NAUKRI',
          ownerId: tlA.id,
        },
      })
    ).id;
    f.leadB = (
      await prisma.lead.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Deepa lead B ${TAG}`,
          phone: randomPhone(),
          source: 'NAUKRI',
          ownerId: mgrB.id,
        },
      })
    ).id;

    // Vendors (T-307): A is managed by Manager A, B by Manager B. Each has one candidate it
    // submitted (labels `vendCandA` / `vendCandB`, not `cand…`, so the candidate scope cases ignore them).
    const vendorA = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa vendor A ${TAG}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: mgrA.id,
        createdById: boss.id,
      },
    });
    const vendorB = await prisma.vendor.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa vendor B ${TAG}`,
        city: 'Pune',
        contactName: 'Deepa',
        contactPhone: randomPhone(),
        ownerId: mgrB.id,
        createdById: boss.id,
      },
    });
    f.vendorA = vendorA.id;
    f.vendorB = vendorB.id;
    f.vendCandA = (
      await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa vendor candidate A',
          phone: randomPhone(),
          ownerId: mgrA.id,
          vendorId: vendorA.id,
          vendorConsentAt: new Date(),
        },
      })
    ).id;
    f.vendCandB = (
      await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa vendor candidate B',
          phone: randomPhone(),
          ownerId: mgrB.id,
          vendorId: vendorB.id,
          vendorConsentAt: new Date(),
        },
      })
    ).id;
    // T-2338a (D-22338a): vendor A's candidate owned by its mapped recruiter (recA), not put forward to a job. Manager A
    // reads it through the vendor they own, never writes it; Manager B never sees it. Label `cand…`, so the
    // candidateScope builder case checks it too.
    f.candV = (
      await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa vendor candidate V',
          phone: randomPhone(),
          ownerId: recA.id,
          vendorId: vendorA.id,
          vendorConsentAt: new Date(),
        },
      })
    ).id;

    // Vendor payouts (T-702): A is owed to vendor A (Manager A), B to vendor B (Manager B).
    f.payoutA = (
      await prisma.vendorPayout.create({
        data: {
          vendorId: vendorA.id,
          joiningId: f.joiningA,
          kind: 'FLAT',
          flatPaise: 100,
          amountPaise: 100,
          dueOn: DAY_DATE,
        },
      })
    ).id;
    f.payoutB = (
      await prisma.vendorPayout.create({
        data: {
          vendorId: vendorB.id,
          joiningId: f.joiningB,
          kind: 'FLAT',
          flatPaise: 100,
          amountPaise: 100,
          dueOn: DAY_DATE,
        },
      })
    ).id;

    // Expenses: A is logged by Accounts (Manager A's report), B by Manager B.
    f.expenseA = (
      await prisma.expense.create({
        data: {
          title: `Deepa expense A ${TAG}`,
          category: 'OTHER',
          amountPaise: 100,
          spentOn: DAY_DATE,
          submittedById: acc.id,
        },
      })
    ).id;
    f.expenseB = (
      await prisma.expense.create({
        data: {
          title: `Deepa expense B ${TAG}`,
          category: 'OTHER',
          amountPaise: 100,
          spentOn: DAY_DATE,
          submittedById: mgrB.id,
        },
      })
    ).id;

    f.payslipA = (
      await prisma.payslip.create({
        data: {
          userId: recA.id,
          month: new Date(`${MONTH}-01T00:00:00.000Z`),
          grossPaise: 100,
          generatedById: boss.id,
        },
      })
    ).id;

    // Announcements by the Owner, Manager A, TL A and Manager B.
    const announce = async (authorId: string, label: string) =>
      (
        await prisma.announcement.create({
          data: {
            title: `Deepa announcement ${label} ${TAG}`,
            body: 'Deepa',
            createdById: authorId,
          },
        })
      ).id;
    f.annBoss = await announce(boss.id, 'boss');
    f.annMgrA = await announce(mgrA.id, 'mgrA');
    f.annTlA = await announce(tlA.id, 'tlA');
    f.annMgrB = await announce(mgrB.id, 'mgrB');

    // Daily feedback by recruiter A, recruiter B and TL A.
    const feedback = async (authorId: string, label: string) =>
      (
        await prisma.dailyFeedback.create({
          data: { authorId, date: DAY_DATE, body: `Deepa ${label} ${TAG}` },
        })
      ).id;
    f.feedbackA = await feedback(recA.id, 'recA');
    f.feedbackB = await feedback(recB.id, 'recB');
    f.feedbackT = await feedback(tlA.id, 'tlA');

    // Performance rewards (T-405): to recruiter A, recruiter B and TL A, all given by the Owner.
    const reward = async (recipientId: string, label: string) =>
      (
        await prisma.performanceReward.create({
          data: {
            recipientId,
            month: new Date('2026-01-01T00:00:00.000Z'),
            title: `Deepa ${label} ${TAG}`,
            grantedById: boss.id,
          },
        })
      ).id;
    f.rewardA = await reward(recA.id, 'recA');
    f.rewardB = await reward(recB.id, 'recB');
    f.rewardT = await reward(tlA.id, 'tlA');

    // Incentives (T-783, D-119): a rule each from the Owner and the two Managers, and one monthly-slab incentive
    // (no joining needed) each for recruiter A, recruiter B and TL A; recruiter A's is approved so Accounts sees it.
    const incentiveRule = async (createdById: string, label: string) =>
      (
        await prisma.incentiveRule.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Deepa ${label} ${TAG}`,
            roleScope: 'RECRUITER',
            kind: 'PER_JOINING',
            amountPaise: 100_000,
            activeFrom: new Date('2026-01-01T00:00:00.000Z'),
            // Paused: these rows only test scope, and an active company-wide rule would raise incentives for every
            // joining other spec files make at the same time.
            active: false,
            createdById,
          },
        })
      ).id;
    f.incentiveRule_boss = await incentiveRule(boss.id, 'ruleBoss');
    f.incentiveRule_A = await incentiveRule(mgrA.id, 'ruleA');
    f.incentiveRule_B = await incentiveRule(mgrB.id, 'ruleB');
    const incentive = async (
      recipientId: string,
      label: string,
      approved: boolean,
    ) =>
      (
        await prisma.incentive.create({
          data: {
            ruleId: f.incentiveRule_boss as string,
            recipientId,
            month: new Date('2026-01-01T00:00:00.000Z'),
            ruleName: `Deepa ${label} ${TAG}`,
            kind: 'SLAB',
            ratePaise: 100_000,
            joiningCount: 2,
            amountPaise: 200_000,
            dueOn: new Date('2026-02-01T00:00:00.000Z'),
            ...(approved && {
              status: 'APPROVED' as const,
              approvedById: boss.id,
              approvedAt: new Date('2026-02-02T00:00:00.000Z'),
            }),
          },
        })
      ).id;
    f.incentive_A = await incentive(recA.id, 'recA', true);
    f.incentive_B = await incentive(recB.id, 'recB', false);
    f.incentive_T = await incentive(tlA.id, 'tlA', false);

    // Tasks: given to the A and B recruiters by their Managers.
    f.taskA = (
      await prisma.task.create({
        data: {
          title: `Deepa task A ${TAG}`,
          assigneeId: recA.id,
          createdById: mgrA.id,
        },
      })
    ).id;
    f.taskB = (
      await prisma.task.create({
        data: {
          title: `Deepa task B ${TAG}`,
          assigneeId: recB.id,
          createdById: mgrB.id,
        },
      })
    ).id;

    // Meetings: organised by the TLs, attended by their recruiters.
    f.meetingA = (
      await prisma.meeting.create({
        data: {
          title: `Deepa meeting A ${TAG}`,
          startsAt: new Date('2099-01-01T05:00:00.000Z'),
          endsAt: new Date('2099-01-01T06:00:00.000Z'),
          organizerId: tlA.id,
          attendees: { create: { userId: recA.id } },
        },
      })
    ).id;
    f.meetingB = (
      await prisma.meeting.create({
        data: {
          title: `Deepa meeting B ${TAG}`,
          startsAt: new Date('2099-01-01T05:00:00.000Z'),
          endsAt: new Date('2099-01-01T06:00:00.000Z'),
          organizerId: tlB.id,
          attendees: { create: { userId: recB.id } },
        },
      })
    ).id;

    // Attendance and leave: recruiter A, recruiter B and Accounts.
    const attendance = async (userId: string) =>
      (
        await prisma.attendanceDay.create({
          data: {
            userId,
            day: DAY_DATE,
            checkInAt: new Date(`${DAY}T04:00:00Z`),
          },
        })
      ).id;
    f.attendanceRecA = await attendance(recA.id);
    f.attendanceRecB = await attendance(recB.id);
    f.attendanceAcc = await attendance(acc.id);
    const leave = async (userId: string, label: string) => {
      const id = (
        await prisma.leaveRequest.create({
          data: {
            userId,
            startDate: DAY_DATE,
            endDate: DAY_DATE,
            ...(await leaveFields(prisma, DAY, DAY)),
            reason: `Deepa leave ${label} ${TAG}`,
          },
        })
      ).id;
      created.leaveIds.push(id);
      return id;
    };
    f.leaveA = await leave(recA.id, 'A');
    f.leaveB = await leave(recB.id, 'B');
    f.leaveAcc = await leave(acc.id, 'acc');

    // Users are rows too (employee edits, people scopes).
    for (const key of USER_KEYS) f[`user_${key}`] = users[key].id;

    fixtureIdsOf = (prefix) =>
      Object.entries(fx)
        .filter(([label]) => label.startsWith(prefix))
        .map(([, id]) => id);
  });

  afterAll(async () => {
    const leaveIds = created.leaveIds;
    const where = (field: string, list: string[]) => ({
      where: { [field]: { in: list } },
    });
    await prisma.notification.deleteMany(where('userId', userIds));
    await prisma.leaveStatusChange.deleteMany(
      where('leaveRequestId', leaveIds),
    );
    await prisma.leaveRequest.deleteMany(where('id', leaveIds));
    await prisma.attendanceDay.deleteMany(where('userId', userIds));
    await prisma.meetingAttendee.deleteMany(where('userId', userIds));
    await prisma.meeting.deleteMany(where('organizerId', userIds));
    await prisma.task.deleteMany(where('createdById', userIds));
    await prisma.dailyFeedback.deleteMany(where('authorId', userIds));
    await prisma.incentiveEvent.deleteMany({
      where: { incentive: { recipientId: { in: userIds } } },
    });
    await prisma.incentive.deleteMany(where('recipientId', userIds));
    await prisma.incentiveRuleSlab.deleteMany({
      where: { rule: { createdById: { in: userIds } } },
    });
    await prisma.incentiveRuleChange.deleteMany(where('changedById', userIds));
    await prisma.incentiveRule.deleteMany(where('createdById', userIds));
    await prisma.performanceReward.deleteMany(where('recipientId', userIds));
    await prisma.announcement.deleteMany(where('createdById', userIds));
    await prisma.payslipVoid.deleteMany(where('voidedById', userIds));
    await prisma.payslip.deleteMany(where('userId', userIds));
    await prisma.expenseStatusChange.deleteMany(where('changedById', userIds));
    await prisma.expense.deleteMany(where('submittedById', userIds));
    await prisma.lead.deleteMany(where('ownerId', userIds));
    await prisma.paymentReversal.deleteMany(where('reversedById', userIds));
    await prisma.payment.deleteMany(where('recordedById', userIds));
    await prisma.receipt.deleteMany(where('recordedById', userIds));
    await prisma.invoiceVoid.deleteMany(where('voidedById', userIds));
    await prisma.invoiceLine.deleteMany({
      where: { invoice: { createdById: { in: userIds } } },
    });
    await prisma.invoice.deleteMany(where('createdById', userIds));
    await restoreCompanySettings(prisma);
    await prisma.companySettingsChange.deleteMany(
      where('changedById', userIds),
    );
    await prisma.vendorPayoutEvent.deleteMany({
      where: { payout: { joining: { createdById: { in: userIds } } } },
    });
    await prisma.vendorPayoutPayment.deleteMany({
      where: { payout: { joining: { createdById: { in: userIds } } } },
    });
    await prisma.vendorPayoutAdjustment.deleteMany({
      where: { payout: { joining: { createdById: { in: userIds } } } },
    });
    await prisma.vendorPayout.deleteMany({
      where: { joining: { createdById: { in: userIds } } },
    });
    await prisma.offerLetter.deleteMany(where('createdById', userIds));
    await deleteHelperInvoices(prisma);
    await prisma.joining.deleteMany(where('createdById', userIds));
    await prisma.interview.deleteMany(where('createdById', userIds));
    // A move on a submission with a pending request closes it and writes a status row (T-816).
    await prisma.stageRequestStatusChange.deleteMany({
      where: { request: { submissionId: { in: created.submissionIds } } },
    });
    await prisma.stageChangeRequest.deleteMany(
      where('submissionId', created.submissionIds),
    );
    await prisma.submissionStageChange.deleteMany(
      where('submissionId', created.submissionIds),
    );
    await prisma.submission.deleteMany(where('id', created.submissionIds));
    await prisma.candidate.deleteMany(where('ownerId', userIds));
    await prisma.vendorRequirement.deleteMany(where('assignedById', userIds));
    await prisma.vendorUser.deleteMany(where('createdById', userIds));
    await prisma.vendor.deleteMany(where('createdById', userIds));
    await prisma.requirementAssignment.deleteMany(
      where('assignedById', userIds),
    );
    await prisma.requirement.deleteMany(where('createdById', userIds));
    await prisma.clientContact.deleteMany(
      where('clientId', [fx.clientA, fx.clientB].filter(Boolean)),
    );
    await prisma.client.deleteMany(where('createdById', userIds));
    await prisma.user.updateMany({
      where: { id: { in: userIds } },
      data: { reportsToId: null },
    });
    await prisma.user.deleteMany(where('id', userIds));
    await app.close();
  });

  // ---- matrix helpers --------------------------------------------------------------------------

  function assertStatus(status: number, expected: Exp, body: unknown) {
    const message = JSON.stringify(body);
    if (expected === 'OK') {
      expect([200, 201], message).toContain(status);
    } else {
      expect(status, message).toBe(expected);
    }
  }

  const rowCases = (row: Row) =>
    ROLE_ORDER.map((role, i) => [role, row[i]] as const);

  /** List: each role sees exactly the labelled rows (fixtures only), or gets 403. */
  function listMatrix(
    model: string,
    path: () => string,
    labels: readonly string[],
    visible: ListRow,
    idOf: (item: Record<string, unknown>) => string = (item) =>
      item.id as string,
  ) {
    it.each(ROLE_ORDER.map((role, i) => [role, visible[i]] as const))(
      `${model}: list as %s`,
      async (role, expected) => {
        const res = await get(cookies[role], path());
        if (expected === 403) {
          expect(res.status, JSON.stringify(res.body)).toBe(403);
          return;
        }
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        if (expected === 'ANY') return;
        const mine = new Map(labels.map((label) => [fx[label], label]));
        const seen = (res.body.items as Record<string, unknown>[])
          .map((item) => mine.get(idOf(item)))
          .filter((label): label is string => label !== undefined);
        expect(seen.sort()).toEqual([...expected].sort());
      },
    );
  }

  /** Read one row by id: A is in Manager A's chain, B is not. */
  function readMatrix(
    model: string,
    path: (id: string) => string,
    targets: { A: string; B: string },
    A: Row,
    B: Row,
  ) {
    for (const [which, expected] of [
      ['A', A],
      ['B', B],
    ] as const) {
      it.each(rowCases(expected))(
        `${model}: read ${which} as %s -> %s`,
        async (role, exp) => {
          const res = await get(cookies[role], path(fx[targets[which]]));
          assertStatus(res.status, exp, res.body);
        },
      );
    }
  }

  /** Write one row: 403 from `@Roles`, 404 outside the scope, success otherwise. */
  function writeMatrix(
    model: string,
    call: (cookie: string, id: string) => request.Test,
    targets: { A: string; B: string },
    A: Row,
    B: Row,
    reset: () => Promise<void> = async () => {},
  ) {
    for (const [which, expected] of [
      ['A', A],
      ['B', B],
    ] as const) {
      it.each(rowCases(expected))(
        `${model}: write ${which} as %s -> %s`,
        async (role, exp) => {
          await reset();
          const res = await call(cookies[role], fx[targets[which]]);
          assertStatus(res.status, exp, res.body);
        },
      );
    }
  }

  // ---- HTTP matrix -----------------------------------------------------------------------------

  describe('clients and contacts', () => {
    listMatrix(
      'clients',
      () => `/clients?pageSize=100&q=${TAG}`,
      ['clientA', 'clientB'],
      [
        ['clientA', 'clientB'],
        ['clientA'],
        ['clientA'],
        NO,
        ['clientA', 'clientB'],
      ],
    );
    readMatrix(
      'clients',
      (id) => `/clients/${id}`,
      { A: 'clientA', B: 'clientB' },
      [OK, OK, OK, 403, OK],
      [OK, 404, 404, 403, OK],
    );
    writeMatrix(
      'clients',
      (cookie, id) => patch(cookie, `/clients/${id}`, { industry: 'Deepa' }),
      { A: 'clientA', B: 'clientB' },
      [OK, OK, 403, 403, 403],
      [OK, 404, 403, 403, 403],
    );
    readMatrix(
      'client contacts',
      (id) => `/clients/${id}/contacts`,
      { A: 'clientA', B: 'clientB' },
      [OK, OK, OK, 403, OK],
      [OK, 404, 404, 403, OK],
    );
    writeMatrix(
      'client contacts',
      (cookie, id) => {
        const clientId = id === fx.contactA ? fx.clientA : fx.clientB;
        return patch(cookie, `/clients/${clientId}/contacts/${id}`, {
          designation: 'Deepa',
        });
      },
      { A: 'contactA', B: 'contactB' },
      [OK, OK, 403, 403, 403],
      [OK, 404, 403, 403, 403],
    );
  });

  describe('requirements', () => {
    listMatrix(
      'requirements',
      () => `/requirements?pageSize=100&q=${TAG}`,
      ['reqA', 'reqB'],
      [['reqA', 'reqB'], ['reqA'], ['reqA'], ['reqA'], NO],
    );
    readMatrix(
      'requirements',
      (id) => `/requirements/${id}`,
      { A: 'reqA', B: 'reqB' },
      [OK, OK, OK, OK, 403],
      [OK, 404, 404, 404, 403],
    );
    writeMatrix(
      'requirements',
      (cookie, id) =>
        patch(cookie, `/requirements/${id}`, { location: 'Deepa' }),
      { A: 'reqA', B: 'reqB' },
      [OK, OK, 403, 403, 403],
      [OK, 404, 403, 403, 403],
    );
  });

  describe('candidates', () => {
    listMatrix(
      'candidates',
      () => `/candidates?pageSize=100&q=${TAG}`,
      ['candA', 'candB', 'candM'],
      [
        ['candA', 'candB', 'candM'],
        ['candA', 'candM'],
        ['candA'],
        ['candA'],
        NO,
      ],
    );
    readMatrix(
      'candidates',
      (id) => `/candidates/${id}`,
      { A: 'candA', B: 'candB' },
      [OK, OK, OK, OK, 403],
      [OK, 404, 404, 404, 403],
    );
    writeMatrix(
      'candidates',
      (cookie, id) => patch(cookie, `/candidates/${id}`, { notes: 'Deepa' }),
      { A: 'candA', B: 'candB' },
      [OK, OK, OK, OK, 403],
      [OK, 404, 404, 404, 403],
    );
    // T-2338a (D-22338a): the vendor's Manager reads the mapped recruiter's vendor candidate, never edits it.
    readMatrix(
      'candidates (own vendor, recruiter-owned)',
      (id) => `/candidates/${id}`,
      { A: 'candV', B: 'candV' },
      [OK, OK, OK, OK, 403],
      [OK, OK, OK, OK, 403],
    );
    writeMatrix(
      'candidates (own vendor, recruiter-owned)',
      (cookie, id) => patch(cookie, `/candidates/${id}`, { notes: 'Deepa' }),
      { A: 'candV', B: 'candV' },
      [OK, 404, OK, OK, 403],
      [OK, 404, OK, OK, 403],
    );
    it("candidates (own vendor, recruiter-owned): another vendor's Manager gets 404", async () => {
      const other = mgrBCookie;
      expect((await get(other, `/candidates/${fx.candV}`)).status).toBe(404);
      expect(
        (await patch(other, `/candidates/${fx.candV}`, { notes: 'Deepa' }))
          .status,
      ).toBe(404);
    });
  });

  describe('submissions', () => {
    const resetSubmissions = async () => {
      await prisma.submission.updateMany({
        where: { id: { in: created.submissionIds } },
        data: { stage: 'INTERESTED' },
      });
      await prisma.submissionStageChange.deleteMany({
        where: {
          submissionId: { in: created.submissionIds },
          id: { notIn: [fx.stageA, fx.stageB] },
        },
      });
    };
    listMatrix(
      'submissions',
      () => `/submissions?pageSize=100&q=${TAG}`,
      ['subA', 'subB'],
      [['subA', 'subB'], ['subA'], ['subA'], ['subA'], NO],
    );
    readMatrix(
      'submissions',
      (id) => `/submissions/${id}`,
      { A: 'subA', B: 'subB' },
      [OK, OK, OK, OK, 403],
      [OK, 404, 404, 404, 403],
    );
    readMatrix(
      'submission stage changes',
      (id) => `/submissions/${id}/stage-changes`,
      { A: 'subA', B: 'subB' },
      [OK, OK, OK, OK, 403],
      [OK, 404, 404, 404, 403],
    );
    writeMatrix(
      'submissions',
      (cookie, id) =>
        post(cookie, `/submissions/${id}/move`, { stage: 'CV_SUBMITTED' }),
      { A: 'subA', B: 'subB' },
      [OK, OK, OK, OK, 403],
      [OK, 404, 404, 404, 403],
      resetSubmissions,
    );
  });

  describe('leads', () => {
    listMatrix(
      'leads',
      () => `/leads?pageSize=100&q=${TAG}`,
      ['leadA', 'leadB'],
      [['leadA', 'leadB'], ['leadA'], ['leadA'], NO, NO],
    );
    readMatrix(
      'leads',
      (id) => `/leads/${id}`,
      { A: 'leadA', B: 'leadB' },
      [OK, OK, OK, 403, 403],
      [OK, 404, 404, 403, 403],
    );
    writeMatrix(
      'leads',
      (cookie, id) => patch(cookie, `/leads/${id}`, { notes: 'Deepa' }),
      { A: 'leadA', B: 'leadB' },
      [OK, OK, OK, 403, 403],
      [OK, 404, 404, 403, 403],
    );
  });

  describe('vendors (T-307)', () => {
    listMatrix(
      'vendors',
      () => `/vendors?pageSize=100&q=${TAG}`,
      ['vendorA', 'vendorB'],
      [['vendorA', 'vendorB'], ['vendorA'], NO, NO, ['vendorA', 'vendorB']],
    );
    readMatrix(
      'vendors',
      (id) => `/vendors/${id}`,
      { A: 'vendorA', B: 'vendorB' },
      [OK, OK, 403, 403, OK],
      [OK, 404, 403, 403, OK],
    );
    writeMatrix(
      'vendors',
      (cookie, id) => patch(cookie, `/vendors/${id}`, { city: 'Deepa City' }),
      { A: 'vendorA', B: 'vendorB' },
      [OK, OK, 403, 403, 403],
      [OK, 404, 403, 403, 403],
    );
  });

  describe('vendor payouts (T-702)', () => {
    listMatrix(
      'vendor payouts',
      () => `/vendor-payouts?pageSize=100&q=${TAG}`,
      ['payoutA', 'payoutB'],
      [['payoutA', 'payoutB'], ['payoutA'], NO, NO, ['payoutA', 'payoutB']],
    );
    // Paying (T-514) is the Owner's and Accounts': a Manager is refused even on their own vendor's.
    // Paying needs the client to have paid (T-995, D-391): settle both placements' invoices for these cases only.
    const setSettled = async (paid: boolean) => {
      for (const id of [fx.invoiceA, fx.invoiceB]) {
        const invoice = await prisma.invoice.findUniqueOrThrow({
          where: { id },
          select: { totalPaise: true },
        });
        await prisma.invoice.update({
          where: { id },
          data: { settledPaise: paid ? invoice.totalPaise : 0 },
        });
      }
    };
    afterAll(() => setSettled(false));
    const resetPayouts = async () => {
      await setSettled(true);
      const ids = [fx.payoutA, fx.payoutB];
      await prisma.vendorPayoutEvent.deleteMany({
        where: { payoutId: { in: ids } },
      });
      await prisma.vendorPayoutPayment.deleteMany({
        where: { payoutId: { in: ids } },
      });
      await prisma.vendorPayout.updateMany({
        where: { id: { in: ids } },
        data: {
          status: 'DUE',
          paidPaise: 0,
          paidOn: null,
          method: null,
          tdsPaise: null,
          paidById: null,
          // A payout is paid only once approved (T-850).
          approvedAt: new Date(),
          approvedById: fx.user_boss,
        },
      });
    };
    writeMatrix(
      'vendor payouts',
      (cookie, id) =>
        post(cookie, `/vendor-payouts/${id}/pay`, {
          paidOn: DAY,
          method: 'CASH',
        }),
      { A: 'payoutA', B: 'payoutB' },
      [OK, 403, 403, 403, OK],
      [OK, 403, 403, 403, OK],
      resetPayouts,
    );
  });

  describe('expenses', () => {
    const resetExpenses = async () => {
      await prisma.expenseStatusChange.deleteMany({
        where: { expenseId: { in: [fx.expenseA, fx.expenseB] } },
      });
      await prisma.expense.updateMany({
        where: { id: { in: [fx.expenseA, fx.expenseB] } },
        data: { status: 'PENDING' },
      });
    };
    listMatrix(
      'expenses',
      () => `/expenses?pageSize=100&q=${TAG}`,
      ['expenseA', 'expenseB'],
      [
        ['expenseA', 'expenseB'],
        ['expenseA'],
        NO,
        NO,
        ['expenseA', 'expenseB'],
      ],
    );
    readMatrix(
      'expenses',
      (id) => `/expenses/${id}`,
      { A: 'expenseA', B: 'expenseB' },
      [OK, OK, 403, 403, OK],
      [OK, 404, 403, 403, OK],
    );
    writeMatrix(
      'expenses',
      (cookie, id) => post(cookie, `/expenses/${id}/approve`, {}),
      { A: 'expenseA', B: 'expenseB' },
      [OK, OK, 403, 403, 403],
      [OK, 404, 403, 403, 403],
      resetExpenses,
    );
  });

  describe('payslips', () => {
    // Only the Owner and Accounts have a payslip route, so a 404 for another role is unreachable
    // over HTTP: `payslipScope` giving every other role no row is checked in the builder section.
    const resetPayslip = async () => {
      await prisma.payslipVoid.deleteMany({
        where: { payslipId: fx.payslipA },
      });
      await prisma.payslip.update({
        where: { id: fx.payslipA },
        data: { archivedAt: null },
      });
    };
    listMatrix(
      'payslips',
      () => `/payslips?pageSize=100&month=${MONTH}`,
      ['payslipA'],
      [['payslipA'], NO, NO, NO, ['payslipA']],
    );
    readMatrix(
      'payslips',
      (id) => `/payslips/${id}`,
      { A: 'payslipA', B: 'payslipA' },
      [OK, 403, 403, 403, OK],
      [OK, 403, 403, 403, OK],
    );
    writeMatrix(
      'payslips',
      (cookie, id) => post(cookie, `/payslips/${id}/void`, { reason: 'Deepa' }),
      { A: 'payslipA', B: 'payslipA' },
      [OK, 403, 403, 403, OK],
      [OK, 403, 403, 403, OK],
      resetPayslip,
    );
  });

  describe('invoices (T-501)', () => {
    // A TL and a Recruiter have no invoice route, so their 404 is unreachable over HTTP:
    // `invoiceScope` giving them no row is checked in the builder section.
    const resetInvoices = async () => {
      await prisma.invoiceVoid.deleteMany({
        where: { invoiceId: { in: [fx.invoiceA, fx.invoiceB] } },
      });
      await prisma.invoiceLine.updateMany({
        where: { invoiceId: { in: [fx.invoiceA, fx.invoiceB] } },
        data: { archivedAt: null },
      });
      await prisma.invoice.updateMany({
        where: { id: { in: [fx.invoiceA, fx.invoiceB] } },
        data: { status: 'ISSUED' },
      });
    };
    listMatrix(
      'invoices',
      () => `/invoices?pageSize=100&q=${TAG}`,
      ['invoiceA', 'invoiceB'],
      [
        ['invoiceA', 'invoiceB'],
        ['invoiceA'],
        NO,
        NO,
        ['invoiceA', 'invoiceB'],
      ],
    );
    readMatrix(
      'invoices',
      (id) => `/invoices/${id}`,
      { A: 'invoiceA', B: 'invoiceB' },
      [OK, OK, 403, 403, OK],
      [OK, 404, 403, 403, OK],
    );
    writeMatrix(
      'invoices',
      (cookie, id) => post(cookie, `/invoices/${id}/void`, { reason: 'Deepa' }),
      { A: 'invoiceA', B: 'invoiceB' },
      [OK, 403, 403, 403, OK],
      [OK, 403, 403, 403, OK],
      resetInvoices,
    );
    // Raising: a Manager reads their clients' invoices but never raises (403 before the body is read).
    it.each(['MANAGER', 'TL', 'RECRUITER'] as const)(
      'invoices: raise as %s -> 403',
      async (role) => {
        const res = await post(cookies[role], '/invoices', {
          clientId: fx.clientA,
          joiningIds: [fx.joiningA],
        });
        expect(res.status, JSON.stringify(res.body)).toBe(403);
      },
    );
    listMatrix(
      'billable joinings',
      () => `/invoices/billable-joinings?clientId=${fx.clientA}`,
      [],
      ['ANY', 'ANY', NO, NO, 'ANY'],
    );
  });

  describe('payments (T-502)', () => {
    const resetPayments = async () => {
      await prisma.paymentReversal.deleteMany({
        where: { paymentId: { in: [fx.paymentA, fx.paymentB] } },
      });
      await prisma.payment.updateMany({
        where: { id: { in: [fx.paymentA, fx.paymentB] } },
        data: { archivedAt: null },
      });
      await prisma.invoice.updateMany({
        where: {
          payments: { some: { id: { in: [fx.paymentA, fx.paymentB] } } },
        },
        data: { settledPaise: 10 },
      });
      // The payments are 10 paise each, fully allocated from their receipts.
      await prisma.receipt.updateMany({
        where: { id: { in: [fx.receiptA, fx.receiptB] } },
        data: { allocatedPaise: 10 },
      });
    };
    listMatrix(
      'payments',
      () => `/payments?pageSize=100&q=${TAG}`,
      ['paymentA', 'paymentB'],
      [
        ['paymentA', 'paymentB'],
        ['paymentA'],
        NO,
        NO,
        ['paymentA', 'paymentB'],
      ],
    );
    readMatrix(
      'payments',
      (id) => `/payments/${id}`,
      { A: 'paymentA', B: 'paymentB' },
      [OK, OK, 403, 403, OK],
      [OK, 404, 403, 403, OK],
    );
    writeMatrix(
      'payments',
      (cookie, id) =>
        post(cookie, `/payments/${id}/reverse`, { reason: 'Deepa' }),
      { A: 'paymentA', B: 'paymentB' },
      [OK, 403, 403, 403, OK],
      [OK, 403, 403, 403, OK],
      resetPayments,
    );
    // Recording needs the Owner or Accounts; the others are refused before the body is read.
    it.each(['MANAGER', 'TL', 'RECRUITER'] as const)(
      'payments: record as %s -> 403',
      async (role) => {
        const res = await post(cookies[role], '/payments', {
          invoiceId: fx.invoiceA,
          amountPaise: 1,
          receivedOn: DAY,
          method: 'CASH',
        });
        expect(res.status, JSON.stringify(res.body)).toBe(403);
      },
    );
  });

  describe('company settings (T-501)', () => {
    it.each(
      ROLE_ORDER.map(
        (role, i) => [role, [OK, 403, 403, 403, OK][i] as Exp] as const,
      ),
    )('company settings: read as %s -> %s', async (role, exp) => {
      const res = await get(cookies[role], '/company-settings');
      assertStatus(res.status, exp, res.body);
    });
    it.each(
      ROLE_ORDER.map(
        (role, i) => [role, [OK, 403, 403, 403, 403][i] as Exp] as const,
      ),
    )('company settings: write as %s -> %s', async (role, exp) => {
      const res = await put(cookies[role], '/company-settings', {
        gstin: COMPANY_GSTIN,
        state: COMPANY_STATE,
      });
      assertStatus(res.status, exp, res.body);
    });
  });

  describe('announcements', () => {
    const resetAnnouncements = async () => {
      await prisma.announcement.updateMany({
        where: { id: { in: fixtureIdsOf('ann') } },
        data: { archivedAt: null },
      });
    };
    const all = ['annBoss', 'annMgrA', 'annTlA', 'annMgrB'];
    const chainA = ['annBoss', 'annMgrA', 'annTlA'];
    listMatrix(
      'announcements',
      () => `/announcements?pageSize=100&q=${TAG}`,
      all,
      [all, ['annBoss', 'annMgrA'], chainA, chainA, ['annBoss', 'annMgrA']],
    );
    // Archive: the author or the Owner. TL A wrote `annTlA`; nobody in the matrix wrote `annMgrB`.
    writeMatrix(
      'announcements',
      (cookie, id) => post(cookie, `/announcements/${id}/archive`, {}),
      { A: 'annTlA', B: 'annMgrB' },
      [OK, 404, OK, 403, 403],
      [OK, 404, 404, 403, 403],
      resetAnnouncements,
    );
  });

  describe('daily feedback', () => {
    const resetFeedback = async () => {
      await prisma.dailyFeedback.updateMany({
        where: { id: { in: fixtureIdsOf('feedback') } },
        data: { reply: null, reviewedAt: null, reviewedById: null },
      });
    };
    listMatrix(
      'feedback',
      () => `/feedback?pageSize=100&q=${TAG}`,
      ['feedbackA', 'feedbackB', 'feedbackT'],
      [
        ['feedbackA', 'feedbackB', 'feedbackT'],
        ['feedbackA', 'feedbackT'],
        ['feedbackA', 'feedbackT'],
        ['feedbackA'],
        NO,
      ],
    );
    writeMatrix(
      'feedback',
      (cookie, id) =>
        post(cookie, `/feedback/${id}/review`, { reply: 'Deepa' }),
      { A: 'feedbackA', B: 'feedbackB' },
      [OK, OK, OK, 403, 403],
      [OK, 404, 404, 403, 403],
      resetFeedback,
    );
  });

  describe('tasks', () => {
    const resetTasks = async () => {
      await prisma.task.updateMany({
        where: { id: { in: [fx.taskA, fx.taskB] } },
        data: { status: 'TODO', completedAt: null },
      });
    };
    listMatrix(
      'tasks',
      () => `/tasks?pageSize=100&q=${TAG}`,
      ['taskA', 'taskB'],
      [['taskA', 'taskB'], ['taskA'], ['taskA'], ['taskA'], NO],
    );
    // Task A: Manager A made it for recruiter A. TL A sees it but neither made nor owns it, so
    // the task's own rule answers 403, not 404. The assignee may change the status only.
    writeMatrix(
      'tasks',
      (cookie, id) => patch(cookie, `/tasks/${id}`, { status: 'IN_PROGRESS' }),
      { A: 'taskA', B: 'taskB' },
      [OK, OK, 403, OK, 403],
      [OK, 404, 404, 404, 403],
      resetTasks,
    );
  });

  describe('meetings', () => {
    listMatrix(
      'meetings',
      () => `/meetings?pageSize=100&q=${TAG}`,
      ['meetingA', 'meetingB'],
      [['meetingA', 'meetingB'], ['meetingA'], ['meetingA'], ['meetingA'], NO],
    );
    // Meeting A: TL A organises it. Manager A sees it but did not set it up: the meeting's own
    // rule answers 403.
    writeMatrix(
      'meetings',
      (cookie, id) => patch(cookie, `/meetings/${id}`, { notes: 'Deepa' }),
      { A: 'meetingA', B: 'meetingB' },
      [OK, 403, OK, 403, 403],
      [OK, 404, 404, 403, 403],
    );
  });

  describe('attendance and leave', () => {
    const resetLeaves = async () => {
      await prisma.leaveStatusChange.deleteMany({
        where: { leaveRequestId: { in: created.leaveIds } },
      });
      await prisma.leaveRequest.updateMany({
        where: { id: { in: created.leaveIds } },
        data: { status: 'PENDING' },
      });
    };
    const days = ['attendanceRecA', 'attendanceRecB', 'attendanceAcc'];
    listMatrix(
      'attendance',
      () => `/attendance?pageSize=100&from=${DAY}&to=${DAY}`,
      days,
      [
        days,
        ['attendanceRecA', 'attendanceAcc'],
        ['attendanceRecA'],
        ['attendanceRecA'],
        ['attendanceAcc'],
      ],
      (item) => item.id as string,
    );
    // The team board lists people, so ids are compared against the user fixtures. The Owner's
    // board holds every active user (other suites' too), so it is only checked for 200.
    listMatrix(
      'attendance team',
      () => `/attendance/team?pageSize=100&date=${DAY}`,
      ['user_mgrA', 'user_tlA', 'user_acc', 'user_recA', 'user_recB'],
      [
        'ANY',
        ['user_mgrA', 'user_tlA', 'user_acc', 'user_recA'],
        ['user_tlA', 'user_recA'],
        NO,
        NO,
      ],
      (item) => (item.person as { id: string }).id,
    );
    const leaves = ['leaveA', 'leaveB', 'leaveAcc'];
    listMatrix('leaves', () => `/leaves?pageSize=100&q=${TAG}`, leaves, [
      leaves,
      ['leaveA', 'leaveAcc'],
      ['leaveA'],
      ['leaveA'],
      ['leaveAcc'],
    ]);
    // Leave A is recruiter A's, whose manager is TL A: Manager A sees it (two levels down) but
    // may not decide it, and that answers 403.
    writeMatrix(
      'leaves',
      (cookie, id) => post(cookie, `/leaves/${id}/approve`, {}),
      { A: 'leaveA', B: 'leaveB' },
      [OK, 403, OK, 403, 403],
      [OK, 404, 404, 403, 403],
      resetLeaves,
    );
  });

  describe('staff (user edit scope)', () => {
    readMatrix(
      'employees',
      (id) => `/employees/${id}`,
      { A: 'user_recA', B: 'user_recB' },
      [OK, OK, OK, OK, OK],
      [OK, OK, OK, OK, OK],
    );
    writeMatrix(
      'employees',
      (cookie, id) =>
        patch(cookie, `/employees/${id}`, { designation: 'Deepa' }),
      { A: 'user_recA', B: 'user_recB' },
      [OK, OK, 403, 403, 403],
      [OK, 404, 403, 403, 403],
    );
  });

  // ---- builders, directly ----------------------------------------------------------------------

  describe('builders on the database', () => {
    const none: readonly string[] = [];

    /** Visible fixture labels per user, from `docs/data-model.md` → Data scope. Omitted = none. */
    type Expected = Partial<Record<UserKey, readonly string[]>>;
    const cases: {
      name: string;
      prefix: string;
      expected: Expected;
      run: (scope: SessionLike, ids: string[]) => Promise<{ id: string }[]>;
    }[] = [];

    const add = (
      name: string,
      prefix: string,
      expected: Expected,
      run: (scope: SessionLike, ids: string[]) => Promise<{ id: string }[]>,
    ) => cases.push({ name, prefix, expected, run });

    add(
      'clientScope',
      'client',
      {
        boss: ['clientA', 'clientB'],
        mgrA: ['clientA'],
        mgrB: ['clientB'],
        tlA: ['clientA'],
        tlB: ['clientB'],
        recA: ['clientA'],
        recB: ['clientB'],
        acc: ['clientA', 'clientB'],
      },
      (u, ids) =>
        prisma.client.findMany({
          where: { AND: [clientScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'clientContactScope',
      'contact',
      {
        boss: ['contactA', 'contactB'],
        mgrA: ['contactA'],
        mgrB: ['contactB'],
        tlA: ['contactA'],
        tlB: ['contactB'],
        recA: ['contactA'],
        recB: ['contactB'],
        acc: ['contactA', 'contactB'],
      },
      (u, ids) =>
        prisma.clientContact.findMany({
          where: { AND: [clientContactScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'requirementScope',
      'req',
      {
        boss: ['reqA', 'reqB'],
        mgrA: ['reqA'],
        mgrB: ['reqB'],
        tlA: ['reqA'],
        tlB: ['reqB'],
        recA: ['reqA'],
        recB: ['reqB'],
      },
      (u, ids) =>
        prisma.requirement.findMany({
          where: { AND: [requirementScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'candidateScope',
      'cand',
      {
        boss: ['candA', 'candB', 'candM', 'candV'],
        mgrA: ['candA', 'candM', 'candV'],
        mgrB: ['candB'],
        tlA: ['candA', 'candV'],
        tlB: ['candB'],
        recA: ['candA', 'candV'],
        recB: ['candB'],
      },
      (u, ids) =>
        prisma.candidate.findMany({
          where: { AND: [candidateScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    const viaSubmission: Expected = {
      boss: ['A', 'B'],
      mgrA: ['A'],
      mgrB: ['B'],
      tlA: ['A'],
      tlB: ['B'],
      recA: ['A'],
      recB: ['B'],
    };
    const named = (prefix: string): Expected =>
      Object.fromEntries(
        Object.entries(viaSubmission).map(([key, labels]) => [
          key,
          labels.map((l) => `${prefix}${l}`),
        ]),
      );
    add('submissionScope', 'sub', named('sub'), (u, ids) =>
      prisma.submission.findMany({
        where: { AND: [submissionScope(u), { id: { in: ids } }] },
        select: { id: true },
      }),
    );
    add('interviewScope', 'interview', named('interview'), (u, ids) =>
      prisma.interview.findMany({
        where: { AND: [interviewScope(u), { id: { in: ids } }] },
        select: { id: true },
      }),
    );
    add('joiningScope', 'joining', named('joining'), (u, ids) =>
      prisma.joining.findMany({
        where: { AND: [joiningScope(u), { id: { in: ids } }] },
        select: { id: true },
      }),
    );
    add('offerLetterScope', 'offerLetter', named('offerLetter'), (u, ids) =>
      prisma.offerLetter.findMany({
        where: { AND: [offerLetterScope(u), { id: { in: ids } }] },
        select: { id: true },
      }),
    );
    add('stageChangeScope', 'stage', named('stage'), (u, ids) =>
      prisma.submissionStageChange.findMany({
        where: { AND: [stageChangeScope(u), { id: { in: ids } }] },
        select: { id: true },
      }),
    );
    add('stageRequestScope', 'stageRequest', named('stageRequest'), (u, ids) =>
      prisma.stageChangeRequest.findMany({
        where: { AND: [stageRequestScope(u), { id: { in: ids } }] },
        select: { id: true },
      }),
    );
    add(
      'leadScope',
      'lead',
      {
        boss: ['leadA', 'leadB'],
        mgrA: ['leadA'],
        mgrB: ['leadB'],
        tlA: ['leadA'],
      },
      (u, ids) =>
        prisma.lead.findMany({
          where: { AND: [leadScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'vendorScope',
      'vendor',
      {
        boss: ['vendorA', 'vendorB'],
        mgrA: ['vendorA'],
        mgrB: ['vendorB'],
        acc: ['vendorA', 'vendorB'],
      },
      (u, ids) =>
        prisma.vendor.findMany({
          where: { AND: [vendorScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'vendorPayoutScope',
      'payout',
      {
        boss: ['payoutA', 'payoutB'],
        mgrA: ['payoutA'],
        mgrB: ['payoutB'],
        acc: ['payoutA', 'payoutB'],
      },
      (u, ids) =>
        prisma.vendorPayout.findMany({
          where: { AND: [vendorPayoutScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    // The same rule in SQL, for the performance page's sort (T-707): the same rows per user.
    add(
      'vendorScopeSql',
      'vendor',
      {
        boss: ['vendorA', 'vendorB'],
        mgrA: ['vendorA'],
        mgrB: ['vendorB'],
        acc: ['vendorA', 'vendorB'],
      },
      (u, ids) =>
        prisma.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "vendors"
          WHERE ${vendorScopeSql(u)} AND "id" IN (${Prisma.join(ids)})`,
    );
    add(
      'expenseScope',
      'expense',
      {
        boss: ['expenseA', 'expenseB'],
        mgrA: ['expenseA'],
        mgrB: ['expenseB'],
        acc: ['expenseA', 'expenseB'],
      },
      (u, ids) =>
        prisma.expense.findMany({
          where: { AND: [expenseScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'payslipScope',
      'payslip',
      { boss: ['payslipA'], acc: ['payslipA'] },
      (u, ids) =>
        prisma.payslip.findMany({
          where: { AND: [payslipScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'invoiceClientScope',
      'client',
      {
        boss: ['clientA', 'clientB'],
        mgrA: ['clientA'],
        mgrB: ['clientB'],
        acc: ['clientA', 'clientB'],
      },
      (u, ids) =>
        prisma.client.findMany({
          where: { AND: [invoiceClientScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    // The SQL twin of `invoiceClientScope` for the billable list (T-519, D-070): the same rows.
    add(
      'invoiceClientSql',
      'client',
      {
        boss: ['clientA', 'clientB'],
        mgrA: ['clientA'],
        mgrB: ['clientB'],
        acc: ['clientA', 'clientB'],
      },
      (u, ids) =>
        prisma.$queryRaw<{ id: string }[]>`
          SELECT c."id" FROM "clients" c
          WHERE ${invoiceClientSql(u)} AND c."id" IN (${Prisma.join(ids)})`,
    );
    add(
      'invoiceScope',
      'invoice',
      {
        boss: ['invoiceA', 'invoiceB'],
        mgrA: ['invoiceA'],
        mgrB: ['invoiceB'],
        acc: ['invoiceA', 'invoiceB'],
      },
      (u, ids) =>
        prisma.invoice.findMany({
          where: { AND: [invoiceScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    // Finance's view of joinings: Accounts sees them here, though `joiningScope` gives it none (D-037).
    add(
      'billableJoiningScope',
      'joining',
      {
        boss: ['joiningA', 'joiningB'],
        mgrA: ['joiningA'],
        mgrB: ['joiningB'],
        acc: ['joiningA', 'joiningB'],
      },
      (u, ids) =>
        prisma.joining.findMany({
          where: { AND: [billableJoiningScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    // Same view for submissions (T-513): Accounts sees them here, though `submissionScope` gives it none.
    add(
      'billableSubmissionScope',
      'sub',
      {
        boss: ['subA', 'subB'],
        mgrA: ['subA'],
        mgrB: ['subB'],
        acc: ['subA', 'subB'],
      },
      (u, ids) =>
        prisma.submission.findMany({
          where: { AND: [billableSubmissionScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'paymentScope',
      'payment',
      {
        boss: ['paymentA', 'paymentB'],
        mgrA: ['paymentA'],
        mgrB: ['paymentB'],
        acc: ['paymentA', 'paymentB'],
      },
      (u, ids) =>
        prisma.payment.findMany({
          where: { AND: [paymentScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'receiptScope',
      'receipt',
      {
        boss: ['receiptA', 'receiptB'],
        mgrA: ['receiptA'],
        mgrB: ['receiptB'],
        acc: ['receiptA', 'receiptB'],
      },
      (u, ids) =>
        prisma.receipt.findMany({
          where: { AND: [receiptScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'announcementScope',
      'ann',
      {
        boss: ['annBoss', 'annMgrA', 'annTlA', 'annMgrB'],
        mgrA: ['annBoss', 'annMgrA'],
        mgrB: ['annBoss', 'annMgrB'],
        tlA: ['annBoss', 'annMgrA', 'annTlA'],
        tlB: ['annBoss', 'annMgrB'],
        tlNoLine: ['annBoss'],
        recA: ['annBoss', 'annMgrA', 'annTlA'],
        recB: ['annBoss', 'annMgrB'],
        recNoTl: ['annBoss'],
        acc: ['annBoss', 'annMgrA'],
      },
      (u, ids) =>
        prisma.announcement.findMany({
          where: { AND: [announcementScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'dailyFeedbackScope',
      'feedback',
      {
        boss: ['feedbackA', 'feedbackB', 'feedbackT'],
        mgrA: ['feedbackA', 'feedbackT'],
        mgrB: ['feedbackB'],
        tlA: ['feedbackA', 'feedbackT'],
        tlB: ['feedbackB'],
        recA: ['feedbackA'],
        recB: ['feedbackB'],
      },
      (u, ids) =>
        prisma.dailyFeedback.findMany({
          where: { AND: [dailyFeedbackScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'rewardScope',
      'reward',
      {
        boss: ['rewardA', 'rewardB', 'rewardT'],
        mgrA: ['rewardA', 'rewardT'],
        mgrB: ['rewardB'],
        tlA: ['rewardA', 'rewardT'],
        tlB: ['rewardB'],
        recA: ['rewardA'],
        recB: ['rewardB'],
      },
      (u, ids) =>
        prisma.performanceReward.findMany({
          where: { AND: [rewardScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'incentiveScope',
      'incentive_',
      {
        boss: ['incentive_A', 'incentive_B', 'incentive_T'],
        mgrA: ['incentive_A', 'incentive_T'],
        mgrB: ['incentive_B'],
        tlA: ['incentive_A', 'incentive_T'],
        tlB: ['incentive_B'],
        recA: ['incentive_A'],
        recB: ['incentive_B'],
        // Accounts sees only what is approved or paid.
        acc: ['incentive_A'],
      },
      (u, ids) =>
        prisma.incentive.findMany({
          where: { AND: [incentiveScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'incentiveRuleScope',
      'incentiveRule_',
      {
        boss: ['incentiveRule_boss', 'incentiveRule_A', 'incentiveRule_B'],
        // A Manager reads the Owner's rules and their own, never another Manager's.
        mgrA: ['incentiveRule_boss', 'incentiveRule_A'],
        mgrB: ['incentiveRule_boss', 'incentiveRule_B'],
      },
      (u, ids) =>
        prisma.incentiveRule.findMany({
          where: { AND: [incentiveRuleScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'taskScope',
      'task',
      {
        boss: ['taskA', 'taskB'],
        mgrA: ['taskA'],
        mgrB: ['taskB'],
        tlA: ['taskA'],
        tlB: ['taskB'],
        recA: ['taskA'],
        recB: ['taskB'],
      },
      (u, ids) =>
        prisma.task.findMany({
          where: { AND: [taskScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'meetingScope',
      'meeting',
      {
        boss: ['meetingA', 'meetingB'],
        mgrA: ['meetingA'],
        mgrB: ['meetingB'],
        tlA: ['meetingA'],
        tlB: ['meetingB'],
        recA: ['meetingA'],
        recB: ['meetingB'],
      },
      (u, ids) =>
        prisma.meeting.findMany({
          where: { AND: [meetingScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'userEditScope',
      'user_',
      {
        boss: USER_KEYS.map((k) => `user_${k}`),
        mgrA: ['user_tlA', 'user_recA'],
        mgrB: ['user_tlB', 'user_recB'],
      },
      (u, ids) =>
        prisma.user.findMany({
          where: { AND: [userEditScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'peopleScope',
      'user_',
      {
        boss: USER_KEYS.filter((k) => k !== 'acc').map((k) => `user_${k}`),
        mgrA: ['user_mgrA', 'user_tlA', 'user_recA'],
        mgrB: ['user_mgrB', 'user_tlB', 'user_recB'],
        tlA: ['user_tlA', 'user_recA'],
        tlB: ['user_tlB', 'user_recB'],
        tlNoLine: ['user_tlNoLine'],
        recA: ['user_recA'],
        recB: ['user_recB'],
        recNoTl: ['user_recNoTl'],
      },
      (u, ids) =>
        prisma.user.findMany({
          where: { AND: [peopleScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    add(
      'attendancePeopleScope',
      'user_',
      {
        boss: USER_KEYS.map((k) => `user_${k}`),
        mgrA: ['user_mgrA', 'user_tlA', 'user_acc', 'user_recA'],
        mgrB: ['user_mgrB', 'user_tlB', 'user_recB'],
        tlA: ['user_tlA', 'user_recA'],
        tlB: ['user_tlB', 'user_recB'],
        tlNoLine: ['user_tlNoLine'],
        recA: ['user_recA'],
        recB: ['user_recB'],
        recNoTl: ['user_recNoTl'],
        acc: ['user_acc'],
      },
      (u, ids) =>
        prisma.user.findMany({
          where: { AND: [attendancePeopleScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );
    const attendanceExpected: Expected = {
      boss: ['RecA', 'RecB', 'Acc'],
      mgrA: ['RecA', 'Acc'],
      mgrB: ['RecB'],
      tlA: ['RecA'],
      tlB: ['RecB'],
      recA: ['RecA'],
      recB: ['RecB'],
      acc: ['Acc'],
    };
    const withPrefix = (prefix: string): Expected =>
      Object.fromEntries(
        Object.entries(attendanceExpected).map(([key, labels]) => [
          key,
          labels.map((l) => `${prefix}${l}`),
        ]),
      );
    add('attendanceScope', 'attendance', withPrefix('attendance'), (u, ids) =>
      prisma.attendanceDay.findMany({
        where: { AND: [attendanceScope(u), { id: { in: ids } }] },
        select: { id: true },
      }),
    );
    add(
      'leaveScope',
      'leave',
      {
        boss: ['leaveA', 'leaveB', 'leaveAcc'],
        mgrA: ['leaveA', 'leaveAcc'],
        mgrB: ['leaveB'],
        tlA: ['leaveA'],
        tlB: ['leaveB'],
        recA: ['leaveA'],
        recB: ['leaveB'],
        acc: ['leaveAcc'],
      },
      (u, ids) =>
        prisma.leaveRequest.findMany({
          where: { AND: [leaveScope(u), { id: { in: ids } }] },
          select: { id: true },
        }),
    );

    it.each(
      // Built at collection time from the names; the bodies read `cases` at run time.
      [
        'clientScope',
        'clientContactScope',
        'requirementScope',
        'candidateScope',
        'submissionScope',
        'interviewScope',
        'joiningScope',
        'offerLetterScope',
        'stageChangeScope',
        'stageRequestScope',
        'leadScope',
        'vendorScope',
        'vendorPayoutScope',
        'vendorScopeSql',
        'expenseScope',
        'payslipScope',
        'invoiceClientScope',
        'invoiceClientSql',
        'invoiceScope',
        'paymentScope',
        'receiptScope',
        'billableJoiningScope',
        'billableSubmissionScope',
        'announcementScope',
        'dailyFeedbackScope',
        'rewardScope',
        'incentiveScope',
        'incentiveRuleScope',
        'taskScope',
        'meetingScope',
        'userEditScope',
        'peopleScope',
        'attendancePeopleScope',
        'attendanceScope',
        'leaveScope',
      ],
    )('%s shows each user exactly their rows', async (name) => {
      const entry = cases.find((c) => c.name === name)!;
      const fixtureIds = fixtureIdsOf(entry.prefix);
      const labelOf = new Map(
        Object.entries(fx).map(([label, id]) => [id, label]),
      );
      for (const key of USER_KEYS) {
        const rows = await entry.run(users[key], fixtureIds);
        const seen = rows.map((row) => labelOf.get(row.id)!).sort();
        const expected = [...(entry.expected[key] ?? none)].sort();
        expect(seen, `${name} as ${key}`).toEqual(expected);
      }
    });

    it('vendorCandidateScope (T-701) shows a vendor exactly the candidates it submitted', async () => {
      const ids = fixtureIdsOf('vendCand');
      const staffOwned = await prisma.candidate.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa staff candidate',
          phone: randomPhone(),
          ownerId: users.mgrA.id,
        },
        select: { id: true },
      });
      const all = [...ids, staffOwned.id];
      const seen = async (vendorId: string) =>
        (
          await prisma.candidate.findMany({
            where: {
              AND: [
                vendorCandidateScope({
                  id: vendorId,
                  userId: '',
                  isMain: true,
                }),
                { id: { in: all } },
              ],
            },
            select: { id: true },
          })
        ).map((c) => c.id);
      expect(await seen(fx.vendorA)).toEqual([fx.vendCandA]);
      expect(await seen(fx.vendorB)).toEqual([fx.vendCandB]);
      // A vendor id nobody has sees nothing; a staff-owned candidate is in no vendor's scope.
      expect(await seen(randomUUID())).toEqual([]);
    });

    it('vendorRequirementScope (T-705) shows a vendor exactly the requirements shared with it or published', async () => {
      await prisma.vendorRequirement.create({
        data: {
          vendorId: fx.vendorA,
          requirementId: fx.reqA,
          assignedById: users.boss.id,
        },
      });
      const all = [fx.reqA, fx.reqB];
      const seen = async (vendorId: string) =>
        (
          await prisma.requirement.findMany({
            where: {
              AND: [
                vendorRequirementScope({
                  id: vendorId,
                  agencyId: BOOTSTRAP_AGENCY_ID,
                }),
                { id: { in: all } },
              ],
            },
            select: { id: true },
          })
        ).map((r) => r.id);
      expect(await seen(fx.vendorA)).toEqual([fx.reqA]);
      // Another vendor and a vendor id nobody has see nothing; reqB is shared with no one.
      expect(await seen(fx.vendorB)).toEqual([]);
      expect(await seen(randomUUID())).toEqual([]);
      // A job the agency publishes (T-848) is every vendor's, a vendor id nobody has included.
      await prisma.requirement.update({
        where: { id: fx.reqB },
        data: { publishedToVendors: true },
      });
      try {
        expect((await seen(fx.vendorA)).sort()).toEqual([...all].sort());
        expect(await seen(fx.vendorB)).toEqual([fx.reqB]);
      } finally {
        // Published jobs are every vendor's: undo at once, other files run beside this one.
        await prisma.requirement.update({
          where: { id: fx.reqB },
          data: { publishedToVendors: false },
        });
      }
    });

    it('a role with no case is refused, never matched', () => {
      const stranger = {
        id: randomUUID(),
        role: 'NOPE' as never,
        agencyId: randomUUID(),
      };
      const asClient = { ...stranger, reportsToId: null };
      for (const build of [
        () => requirementScope(stranger),
        () => clientScope(asClient),
        () => submissionScope(stranger),
        () => candidateScope(stranger),
        () => userEditScope(stranger),
        () => expenseScope(stranger),
        () => payslipScope(stranger),
        () => invoiceClientScope(stranger),
        () => invoiceClientSql(stranger),
        () => invoiceScope(stranger),
        () => paymentScope(stranger),
        () => receiptScope(stranger),
        () => billableJoiningScope(stranger),
        () => announcementScope(stranger),
        () => dailyFeedbackScope(stranger),
        () => rewardScope(stranger),
        () => incentiveScope(stranger),
        () => incentiveRuleScope(stranger),
        () => peopleScope(stranger),
        () => taskScope(stranger),
        () => meetingScope(stranger),
        () => leadScope(stranger),
        () => vendorScope(stranger),
        () => vendorPayoutScope(stranger),
        () => scheduledReportScope(stranger),
        () => attendancePeopleScope(stranger),
      ]) {
        expect(build).toThrow('No data scope for role NOPE.');
      }
    });

    it('the matrix covers every role', () => {
      expect([...ROLE_ORDER].sort()).toEqual([...ROLES].sort());
    });
  });
});
