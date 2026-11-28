import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomInt, randomUUID } from 'node:crypto';
import type { INestApplication, Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  APP_SETTINGS,
  VENDOR_AGREEMENT_DEFAULT_VERSION,
  type Role,
} from '@fa/shared';
import request from 'supertest';
import {
  APP_SETTING_DEFINITIONS,
  AppSettingsService,
} from './../src/app-settings/app-settings.service.js';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { isUniqueViolation } from './../src/common/prisma-errors.js';
import { deleteInvoices, invoiceJoining } from './payout-invoice-fixture.js';

/** The one password every e2e test user signs in with. */
export const PASSWORD = 'correct-horse-battery';

/** A signed-in-able person made by `createDeepa`. */
export type TestUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  reportsToId: string | null;
  agencyId: string;
  platformAdmin: boolean;
};

/**
 * Ids of every user `createDeepa` made in this spec file, for the file's `afterAll` cleanup. A
 * spec that makes a user another way pushes the id here too. Each e2e file runs in its own
 * worker with its own module instances, so files never share this list.
 */
export const userIds: string[] = [];

/**
 * Override for `AppSettingsService` that always answers with the registry default. The Owner's
 * settings are rows in the one shared database, so a spec that changes one (the assistant limits
 * spec lowers `assistant.questionsPer10Min`) changes it for every spec running at that moment (T-961).
 * A spec whose assertions rest on a default value boots with this: `bootApp({ overrides: [defaultAppSettings] })`.
 */
export const defaultAppSettings = {
  provide: AppSettingsService,
  useValue: {
    get: (key: keyof typeof APP_SETTINGS) =>
      Promise.resolve(APP_SETTINGS[key].default),
  },
};

/**
 * Like `defaultAppSettings`, but with the agency's AI switch on (`assistant.aiEnabled`, T-1910, D-1910: off by default).
 * For specs of the AI writers that script a model.
 */
export const aiOnAppSettings = {
  provide: AppSettingsService,
  useValue: {
    get: (key: keyof typeof APP_SETTINGS) =>
      Promise.resolve(
        key === 'assistant.aiEnabled' ? true : APP_SETTINGS[key].default,
      ),
  },
};

/**
 * AI on by registry default, real settings otherwise (T-1922, D-2030): for a spec that scripts a model and also
 * reads or writes the stored settings (the assistant limits spec).
 */
export const aiOnDefinitions = {
  provide: APP_SETTING_DEFINITIONS,
  useValue: {
    ...APP_SETTINGS,
    'assistant.aiEnabled': {
      ...APP_SETTINGS['assistant.aiEnabled'],
      default: true,
    },
  },
};

let app: INestApplication | undefined;
let prisma: PrismaService | undefined;
const cookies = new Map<string, string>();
let hash: Promise<string> | undefined;
/** The agency `createDeepa` puts people in: the bootstrap one, or the file's own after `useOwnAgency` (T-1670). */
let fileAgencyId = BOOTSTRAP_AGENCY_ID;

/** The provider of the spec's own database client (`bootApp`'s `prisma`), next to the app's `PrismaService`. */
const FIXTURE_PRISMA = 'E2E_FIXTURE_PRISMA';

/**
 * The spec's own client (T-2154, D-22154): its connections carry `fa.audit_log_bypass=delete`, so a spec's fixtures and
 * `afterAll` cleanup delete log rows (and the ON DELETE SET NULL those deletes fire). The app's `PrismaService` has no
 * bypass, as in production, so app code that deletes a log row, or a parent that cascades into one, fails in the suite.
 */
function fixturePrisma(config: ConfigService): PrismaService {
  const url = new URL(config.getOrThrow<string>('DATABASE_URL'));
  url.searchParams.set('options', '-c fa.audit_log_bypass=delete');
  return new PrismaService(new ConfigService({ DATABASE_URL: url.toString() }));
}

/**
 * Builds the app the way production does (`configureApp`) and listens on 127.0.0.1 (T-025).
 * Without an explicit listen, supertest does `listen(0)` on `::` for every request and then calls
 * 127.0.0.1; macOS can hand out a port another process holds on 127.0.0.1, and that process
 * answers instead (a stray 400). `controllers` adds test-only routes next to `AppModule`, so
 * `openapi.json` does not change. `overrides` swaps a provider for a fixed value (the app-settings
 * spec gives the service its own keys, T-740). The app is also what `createDeepa` and `sessionFor` use.
 * `prisma` is the spec's own client (`fixturePrisma`), not the app's: a spy on the app's queries uses
 * `app.get(PrismaService)`. `app.close()` disconnects both.
 */
export async function bootApp(
  options: {
    controllers?: Type<unknown>[];
    overrides?: { provide: string | Type<unknown>; useValue: unknown }[];
  } = {},
): Promise<{ app: INestApplication; prisma: PrismaService }> {
  const builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
    providers: [
      {
        provide: FIXTURE_PRISMA,
        useFactory: fixturePrisma,
        inject: [ConfigService],
      },
    ],
  });
  for (const { provide, useValue } of options.overrides ?? []) {
    builder.overrideProvider(provide).useValue(useValue);
  }
  const moduleFixture = await builder.compile();
  const created = moduleFixture.createNestApplication();
  configureApp(created);
  await created.listen(0, '127.0.0.1');
  const service = created.get<PrismaService>(FIXTURE_PRISMA);
  app = created;
  prisma = service;
  cookies.clear();
  return { app: created, prisma: service };
}

/**
 * The argon2id hash of `PASSWORD`, computed once per test file (T-031). Every test user shares
 * the password, so hashing it per user only burned CPU: argon2id is memory-hard, and with every
 * spec file running in parallel, an `org()` of five people made some tests pass the 5 s limit.
 */
export function testPasswordHash(): Promise<string> {
  hash ??= hashPassword(PASSWORD);
  return hash;
}

/**
 * Makes an agency for this spec file alone, and every later `createDeepa` puts its person there (T-1670). Payroll config
 * (earning, deduction and employer contribution components) is agency-wide, and a run pays everyone salaried in the
 * caller's agency, so files sharing the bootstrap agency read, pay and block the cleanup of each other's rows. A file
 * that writes payroll config or runs payroll calls this in `beforeAll`, after `bootApp`. Each file has its own module
 * instance, so the switch never leaks into another file. Cleanup: `deleteAgencyPayroll` before the file's users go,
 * `deleteOwnAgency` after.
 */
export async function useOwnAgency(): Promise<string> {
  if (!prisma) throw new Error('Call bootApp() before useOwnAgency().');
  const agency = await prisma.agency.create({
    data: { name: 'Deepa Staffing' },
    select: { id: true },
  });
  fileAgencyId = agency.id;
  return agency.id;
}

/**
 * Runs a fixture that edits rows of an append-only audit table (backdating `createdAt`, T-2154, D-22154) in one
 * transaction that lets every write past the trigger. Only for test fixtures; the API never does this.
 */
export async function rewriteLog<T>(
  prisma: PrismaService,
  fixture: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('fa.audit_log_bypass', 'all', true)`;
    return fixture(tx);
  });
}

/**
 * Deletes an agency's payslips (with their lines, voids, approvals and disbursements) and its payroll config: earning,
 * deduction and employer contribution components, overrides, exemptions and their audit rows (T-1670).
 */
export async function deleteAgencyPayroll(
  prisma: PrismaService,
  agencyId: string,
) {
  const payslip = { user: { agencyId } };
  await prisma.payslipVoid.deleteMany({
    where: { OR: [{ payslip }, { replacement: payslip }] },
  });
  await prisma.payslipApprovalEvent.deleteMany({ where: { payslip } });
  await prisma.payslipDisbursementEvent.deleteMany({
    where: { disbursement: { payslip } },
  });
  await prisma.payslipDisbursement.deleteMany({ where: { payslip } });
  await prisma.incentive.updateMany({
    where: { payslip },
    data: { payslipId: null },
  });
  await prisma.payslipDeduction.deleteMany({ where: { payslip } });
  await prisma.payslipEarning.deleteMany({ where: { payslip } });
  await prisma.payslipEmployerContribution.deleteMany({ where: { payslip } });
  await prisma.payslip.deleteMany({ where: payslip });
  const own = { agencyId };
  await prisma.deductionOverrideChange.deleteMany({
    where: { override: { component: own } },
  });
  await prisma.deductionOverride.deleteMany({ where: { component: own } });
  await prisma.deductionComponentChange.deleteMany({ where: own });
  await prisma.deductionComponent.deleteMany({ where: own });
  await prisma.earningComponentChange.deleteMany({ where: own });
  await prisma.earningComponent.deleteMany({ where: own });
  await prisma.employerContributionComponentChange.deleteMany({ where: own });
  await prisma.employerContributionComponent.deleteMany({ where: own });
  await prisma.employerCostExemptionChange.deleteMany({ where: own });
  await prisma.employerCostExemption.deleteMany({ where: own });
}

/** Deletes the agency `useOwnAgency` made, with its subscription rows. Call it after the file's users are gone. */
export async function deleteOwnAgency(prisma: PrismaService) {
  if (fileAgencyId === BOOTSTRAP_AGENCY_ID) return;
  await deleteAgencySubscriptions(prisma, [fileAgencyId]);
  await prisma.agency.delete({ where: { id: fileAgencyId } });
}

/**
 * A person named Deepa with a unique email, who signs in with `PASSWORD`. `extra` sets any other
 * column (`name`, `designation`, `shiftStartMinute`, `salaryPaise`, ...). The id goes into
 * `userIds` for cleanup. The person is in the bootstrap agency, or the file's own after `useOwnAgency`.
 */
export async function createDeepa(
  role: Role,
  reportsToId: string | null = null,
  extra: Partial<Prisma.UserUncheckedCreateInput> = {},
): Promise<TestUser> {
  if (!prisma) throw new Error('Call bootApp() before createDeepa().');
  const user = await prisma.user.create({
    data: {
      agencyId: fileAgencyId,
      name: 'Deepa',
      email: `deepa+${randomUUID()}@example.test`,
      passwordHash: await testPasswordHash(),
      role,
      reportsToId,
      ...extra,
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      reportsToId: true,
      agencyId: true,
      platformAdmin: true,
    },
  });
  userIds.push(user.id);
  return user;
}

/** How long `retireFileUsers` waits for other connections' older transactions before the file's cleanup goes on. */
const RETIRE_WAIT_MS = 15_000;

/**
 * Takes this file's people (`userIds`) out of every notice audience before its `afterAll` deletes them (T-2363b).
 * Agency-wide notices (a posted receipt to every active Owner and Accounts, T-2334; a drop after joining, T-2365; a
 * billing dispute decision) are written for the active people of the writer's agency, so a file sharing the bootstrap
 * agency could read a person here and insert their notice just after this file deleted them: a foreign-key 409 in a
 * test that passes alone. Archived people are in no audience, so this archives them, then waits until every
 * transaction that began before the archive (any that may have read them) has ended. After that no notice for them can
 * be written, and the delete is safe. `test/retire-file-users.ts` calls it after the file's last test.
 */
export async function retireFileUsers(): Promise<void> {
  if (!prisma || userIds.length === 0) return;
  await prisma.user.updateMany({
    where: { id: { in: userIds }, archivedAt: null },
    data: { archivedAt: new Date() },
  });
  const [{ since }] = await prisma.$queryRaw<{ since: Date }[]>`
    SELECT clock_timestamp() AS since`;
  const deadline = Date.now() + RETIRE_WAIT_MS;
  while (Date.now() < deadline) {
    const [{ open }] = await prisma.$queryRaw<{ open: number }[]>`
      SELECT count(*)::int AS open FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid() AND xact_start < ${since}`;
    if (open === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Signs in as this user (once) and returns the `fa_session=...` cookie. */
export async function sessionFor(user: { id: string; email: string }) {
  const cached = cookies.get(user.id);
  if (cached) return cached;
  if (!app) throw new Error('Call bootApp() before sessionFor().');
  const res = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .set('X-Requested-With', 'fetch')
    .send({ email: user.email, password: PASSWORD })
    .expect(200);
  const header = res.headers['set-cookie'] as unknown as string[];
  const cookie = header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  cookies.set(user.id, cookie);
  return cookie;
}

/**
 * Signing in writes the day's check-in (T-818, D-156), so `sessionFor` leaves a row behind. A test
 * that wants people who have not checked in (or a day it sets up itself) clears it after signing in.
 */
export async function forgetCheckIns(
  db: PrismaService,
  ...users: { id: string }[]
) {
  await db.attendanceDay.deleteMany({
    where: { userId: { in: users.map((u) => u.id) } },
  });
}

/** Tables whose rows `changeBehindLock` can lock: a closed list, so the identifier is never input. */
const LOCKABLE_TABLES = {
  clients: Prisma.raw('"clients"'),
  vendors: Prisma.raw('"vendors"'),
  candidates: Prisma.raw('"candidates"'),
  leads: Prisma.raw('"leads"'),
  tasks: Prisma.raw('"tasks"'),
} as const;
type LockableTable = keyof typeof LOCKABLE_TABLES;

/**
 * Runs a change to a row while an API request is parked behind that row's `FOR UPDATE` lock, the
 * interleaving a race produces but without the luck (T-714). It locks the row, fires the request,
 * waits until the database shows a backend blocked by this transaction, runs `change` in the same
 * transaction, commits, and returns the request's response. The request therefore passed its
 * checks before the change and writes after it.
 */
export async function changeBehindLock(
  prisma: PrismaService,
  table: LockableTable,
  id: string,
  change: (tx: Prisma.TransactionClient) => Promise<unknown>,
  fire: () => PromiseLike<request.Response>,
): Promise<request.Response> {
  let response: Promise<request.Response> | undefined;
  await prisma.$transaction(
    async (tx) => {
      const [{ pid }] = await tx.$queryRaw<
        { pid: number }[]
      >`SELECT pg_backend_pid()::int AS pid`;
      await tx.$queryRaw`SELECT "id" FROM ${LOCKABLE_TABLES[table]} WHERE "id" = ${id} FOR UPDATE`;
      response = Promise.resolve(fire());
      const deadline = Date.now() + 10_000;
      for (;;) {
        const [{ n }] = await prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND ${pid} = ANY(pg_blocking_pids(pid))`;
        if (n > 0) break;
        if (Date.now() > deadline) {
          throw new Error('The request never waited on the row lock.');
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await change(tx);
    },
    { timeout: 20_000 },
  );
  return response!;
}

/**
 * The `leaveTypeId` and `halfDays` a leave row needs when a spec writes one straight to the database
 * (T-419): the seeded 'General' type (made here if a test database lacks it), and the calendar
 * days from `startDate` to `endDate` (`YYYY-MM-DD`) in half days (T-760), which is how rows predating T-419 count.
 */
export async function leaveFields(
  prisma: PrismaService,
  startDate: string,
  endDate: string,
): Promise<{ leaveTypeId: string; halfDays: number }> {
  const type =
    (await prisma.leaveType.findFirst({
      where: { name: 'General' },
      select: { id: true },
    })) ??
    (await prisma.leaveType.create({
      data: { agencyId: BOOTSTRAP_AGENCY_ID, name: 'General' },
      select: { id: true },
    }));
  const days =
    Math.round(
      (Date.parse(`${endDate}T00:00:00Z`) -
        Date.parse(`${startDate}T00:00:00Z`)) /
        86_400_000,
    ) + 1;
  return { leaveTypeId: type.id, halfDays: days * 2 };
}

/**
 * Writes a payment straight to the database the way the API would: a receipt of the invoice's
 * client for the same cash and one allocation of it (T-859, D-243). A reversed one (`archivedAt`
 * set) gets a voided receipt with nothing allocated, as the migration does for an old reversed payment. A spec that uses it deletes its receipts
 * (`receipt.deleteMany` by client) after its payments and before its clients.
 */
export async function createPaymentRow(
  prisma: PrismaService,
  { data }: { data: Omit<Prisma.PaymentUncheckedCreateInput, 'receiptId'> },
) {
  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: data.invoiceId },
    select: { clientId: true },
  });
  const receipt = await prisma.receipt.create({
    data: {
      clientId: invoice.clientId,
      amountPaise: data.amountPaise,
      allocatedPaise: data.archivedAt ? 0 : data.amountPaise,
      ...(data.archivedAt && {
        archivedAt: data.archivedAt as Date,
        voidReason: 'Reversed.',
        voidedById: data.recordedById,
      }),
      receivedOn: data.receivedOn as Date,
      method: data.method,
      reference: data.reference ?? null,
      recordedById: data.recordedById,
    },
    select: { id: true },
  });
  return prisma.payment.create({ data: { ...data, receiptId: receipt.id } });
}

/**
 * A `pay` helper for specs that settle vendor payouts through the API (T-850, D-326): a payout is paid only once
 * approved, so each call first approves the payout straight in the database (as `approverId`), then sends the
 * request. The result chains `.expect(status)` like a supertest request.
 */
/** Invoices `ensureClientPaid` wrote; a spec deletes them with `deleteHelperInvoices` before its joinings. */
const helperInvoiceIds: string[] = [];

/**
 * Pays are refused unless the payout is eligible (T-995, D-391): a payout whose joining has no client invoice gets a
 * paid one here, so the specs that exercise payments need not each build one. A joining that already has an invoice
 * line is left alone, so a spec that made an unpaid invoice on purpose still sees the refusal.
 */
async function ensureClientPaid(
  prisma: PrismaService,
  payoutId: string,
  createdById: string,
): Promise<void> {
  const payout = await prisma.vendorPayout.findUnique({
    where: { id: payoutId },
    select: {
      joiningId: true,
      joining: {
        select: {
          invoiceLines: { select: { id: true }, take: 1 },
          submission: {
            select: {
              invoiceLines: { select: { id: true }, take: 1 },
              requirement: {
                select: {
                  clientId: true,
                  client: { select: { agencyId: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (
    !payout ||
    payout.joining.invoiceLines.length > 0 ||
    payout.joining.submission.invoiceLines.length > 0
  ) {
    return;
  }
  try {
    helperInvoiceIds.push(
      await invoiceJoining(prisma, {
        clientId: payout.joining.submission.requirement.clientId,
        joiningId: payout.joiningId,
        createdById,
        paid: true,
        // The client's own agency: a spec on its own agency (`useOwnAgency`) gets its invoice there too (T-2134).
        agencyId: payout.joining.submission.requirement.client.agencyId,
      }),
    );
  } catch (error) {
    // Two payments at once both find no invoice: the second hits the one-live-line index, and the first's invoice serves.
    if (!isUniqueViolation(error)) throw error;
  }
}

export async function deleteHelperInvoices(prisma: PrismaService) {
  await deleteInvoices(prisma, helperInvoiceIds.splice(0));
}

export function payAfterApproval<T extends { status: number }>(
  prisma: PrismaService,
  approverId: string,
  send: (cookie: string, id: string, body: object) => PromiseLike<T>,
) {
  return (cookie: string, id: string, body: object = {}) => {
    const run = ensureClientPaid(prisma, id, approverId)
      .then(() =>
        prisma.vendorPayout.updateMany({
          where: {
            id,
            status: 'DUE',
            approvedAt: null,
            heldAt: null,
            // The real rule: approval waits for the due day (India day), so a not-yet-due payout stays refused.
            dueOn: { lte: toDbDate(indiaDay(new Date())) },
          },
          data: { approvedAt: new Date(), approvedById: approverId },
        }),
      )
      .then(() => send(cookie, id, body));
    return Object.assign(run, {
      expect: async (status: number) => {
        const res = await run;
        if (res.status !== status) {
          throw new Error(
            `expected ${status}, got ${res.status}: ${JSON.stringify((res as { body?: unknown }).body)}`,
          );
        }
        return res;
      },
    });
  };
}

/**
 * Removes the subscription rows of agencies a spec made: the trial the access guard starts on an agency's first request
 * (T-826), and what the runner and billing add to it (T-825, T-826): platform transactions, payments, invoices, expiry
 * notices and subscription changes. Call it before the spec deletes its agencies.
 */
export async function deleteAgencySubscriptions(
  prisma: PrismaService,
  agencyIds: string[],
) {
  const where = { agencyId: { in: agencyIds } };
  // T-1581: the Owner's notices of platform invoices hold the user, so they go with the agency.
  await prisma.notification.deleteMany({
    where: {
      kind: { in: ['PLATFORM_INVOICE_ISSUED', 'PLATFORM_INVOICE_OVERDUE'] },
      user: where,
    },
  });
  await prisma.platformTransaction.deleteMany({ where });
  await prisma.platformPayment.deleteMany({ where });
  await prisma.platformCreditNote.deleteMany({ where });
  await prisma.platformInvoice.deleteMany({ where });
  await prisma.subscriptionNotice.deleteMany({
    where: { subscription: where },
  });
  await prisma.subscriptionChange.deleteMany({
    where: { subscription: where },
  });
  await prisma.agencySubscription.deleteMany({ where });
}

/**
 * A vendor made straight through Prisma has no agreement acceptance, so the portal refuses its candidates (T-1717,
 * D-1710). Pass this as `agreementAcceptances` of `prisma.vendor.create` for a vendor that adds candidates; delete the
 * `vendorAgreementAcceptance` rows before the vendors. It accepts the version in force when it is called (T-2106), so a
 * spec that runs while another publishes a version still gets an accepted vendor.
 */
export async function acceptedAgreement(
  db: PrismaService,
  acceptedById: string,
) {
  const term = await db.vendorAgreementTerm.findFirst({
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  return {
    create: {
      version: term?.version ?? VENDOR_AGREEMENT_DEFAULT_VERSION,
      bodySnapshot: 'Deepa test agreement',
      acceptanceMethod: 'STAFF_RECORDED' as const,
      acceptedById,
    },
  };
}

/**
 * A `subscription_plans.sortOrder` for a test plan (the column is unique). Files that picked from a few hundred
 * numbers collided now and then in a full run (T-1932); this range is wide enough that they do not, and it stays above
 * the shipped plans.
 */
export function testPlanSortOrder(): number {
  return 1_000_000 + randomInt(0, 1_000_000_000);
}

/**
 * Staff add a candidate to a job only after an Interested contact (T-2057, D-2241). Logs one for the candidate's owner
 * straight through Prisma; delete the `candidateContact` rows (`interestedCleanup`) before the candidates.
 */
export async function logInterested(
  prisma: PrismaService,
  candidateId: string,
): Promise<void> {
  const { ownerId } = await prisma.candidate.findUniqueOrThrow({
    where: { id: candidateId },
    select: { ownerId: true },
  });
  await prisma.candidateContact.create({
    data: {
      candidateId,
      contactedById: ownerId,
      channel: 'CALL',
      outcome: 'INTERESTED',
    },
  });
}
