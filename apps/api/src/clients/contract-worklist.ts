import type {
  AgreementRenewalStatus,
  ClientAgreementStatus,
  ClientStatus,
  ContractEndSource,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  agreementClientScope,
  clientAgreementScope,
} from '../common/data-scope.js';
import {
  addDays,
  daysBetween,
  fromDbDate,
  toDbDate,
} from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import { renewalOpenWhere } from './agreement-expiry.js';
import { contractAlertWhere, contractEndsInDays } from './contract-expiry.js';
import type { ContractsEnding } from './dto/contracts-ending.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Db = Pick<Prisma.TransactionClient, 'client' | 'clientAgreement'>;

/** The most contracts the dashboard alert lists; the Renewals page has the rest. */
const ALERT_LISTED = 5;

/** The live agreements with an expiry day, for `contractEnd`: the twin of the filters below. */
export const CONTRACT_END_AGREEMENTS = {
  where: {
    archivedAt: null,
    status: { not: 'TERMINATED' },
    expiresOn: { not: null },
  },
  select: { status: true, expiresOn: true, renewalStatus: true },
} satisfies Prisma.Client$agreementsArgs;

/**
 * The one rule for "this client's contract is ending" (T-2507, T-2389). An agreement still to decide that ends within
 * `alertDays`, or has ended, comes first (`renewalOpenWhere`). Else the client's own contract end date, while it is inside
 * the window (`contractAlertWhere`) and no agreement in the window was already decided. A closed or archived client has
 * nothing to renew. The clients list chip reads it; `clientEndsWhere` is its filter for Renewals and the dashboard.
 */
export function contractEnd(
  client: {
    status: ClientStatus;
    archivedAt: Date | null;
    contractEndsOn: Date | null;
    agreements: {
      status: ClientAgreementStatus;
      expiresOn: Date | null;
      renewalStatus: AgreementRenewalStatus | null;
    }[];
  },
  today: string,
  alertDays: number,
): { daysLeft: number; from: ContractEndSource } | null {
  if (client.archivedAt || client.status === 'CLOSED') return null;
  const near = client.agreements.flatMap(
    ({ status, expiresOn, renewalStatus }) => {
      if (!expiresOn || status === 'TERMINATED') return [];
      const daysLeft = daysBetween(today, fromDbDate(expiresOn));
      return daysLeft <= alertDays ? [{ daysLeft, renewalStatus }] : [];
    },
  );
  if (near.length > 0) {
    const open = near
      .filter((a) => a.renewalStatus === null || a.renewalStatus === 'RENEWED')
      .map((a) => a.daysLeft);
    return open.length > 0
      ? { daysLeft: Math.min(...open), from: 'AGREEMENT' }
      : null;
  }
  const daysLeft = contractEndsInDays(client, today, alertDays);
  return daysLeft === null ? null : { daysLeft, from: 'CLIENT' };
}

/** Clients whose own contract date is the one ending: inside the window, with no agreement that answers for it. */
export function clientEndsWhere(
  today: string,
  alertDays: number,
): Prisma.ClientWhereInput {
  return {
    ...contractAlertWhere(today, alertDays),
    agreements: {
      none: {
        archivedAt: null,
        status: { not: 'TERMINATED' },
        expiresOn: { lte: toDbDate(addDays(today, alertDays)) },
      },
    },
  };
}

/** One contract to renew or decide: an agreement, or (`agreement` null) the client's own contract end date. */
export interface ContractToRenew {
  client: { id: string; code: number; name: string };
  agreement: { id: string; title: string } | null;
  endsOn: string;
  daysLeft: number;
}

interface WorklistInput {
  today: string;
  alertDays: number;
  clientId?: string;
  q?: string;
}

function worklistWhere(caller: Caller, input: WorklistInput) {
  const { today, alertDays, clientId, q } = input;
  const contains = q
    ? ({ contains: q, mode: 'insensitive' } as const)
    : undefined;
  const agreements: Prisma.ClientAgreementWhereInput = {
    AND: [
      clientAgreementScope(caller),
      renewalOpenWhere(today, alertDays),
      ...(clientId ? [{ clientId }] : []),
      ...(contains
        ? [{ OR: [{ title: contains }, { client: { name: contains } }] }]
        : []),
    ],
  };
  const clients: Prisma.ClientWhereInput = {
    AND: [
      agreementClientScope(caller),
      clientEndsWhere(today, alertDays),
      ...(clientId ? [{ id: clientId }] : []),
      ...(contains ? [{ name: contains }] : []),
    ],
  };
  return { agreements, clients };
}

/** How many contracts wait for a renewal decision: the dashboard's alert and the total of the Renewals page. */
export async function countContractsToRenew(
  db: Db,
  caller: Caller,
  input: WorklistInput,
): Promise<number> {
  const where = worklistWhere(caller, input);
  return (
    (await db.clientAgreement.count({ where: where.agreements })) +
    (await db.client.count({ where: where.clients }))
  );
}

/**
 * One page of the contracts to renew, soonest end first. The two sources are read up to the end of the page and merged,
 * so a page never needs more than `page * pageSize` light rows of each.
 */
export async function contractsToRenew(
  db: Db,
  caller: Caller,
  input: WorklistInput,
  { page, pageSize }: { page: number; pageSize: number },
): Promise<{ items: ContractToRenew[]; total: number }> {
  const where = worklistWhere(caller, input);
  const total = await countContractsToRenew(db, caller, input);
  const skip = (page - 1) * pageSize;
  if (skip >= total) return { items: [], total };
  const take = skip + pageSize;
  const client = { select: { id: true, code: true, name: true } } as const;
  const agreements = await db.clientAgreement.findMany({
    where: where.agreements,
    select: { id: true, title: true, expiresOn: true, client },
    orderBy: [{ expiresOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take,
  });
  const clients = await db.client.findMany({
    where: where.clients,
    select: { ...client.select, contractEndsOn: true },
    orderBy: [{ contractEndsOn: 'asc' }, { code: 'asc' }],
    take,
  });
  const rows = [
    ...agreements.map((a) => ({
      client: a.client,
      agreement: { id: a.id, title: a.title },
      endsOn: fromDbDate(a.expiresOn),
    })),
    ...clients.map(({ contractEndsOn, ...c }) => ({
      client: c,
      agreement: null,
      endsOn: fromDbDate(contractEndsOn),
    })),
  ].flatMap(({ endsOn, ...row }) =>
    // Both filters keep only rows with an end day; this narrows the type.
    endsOn === null
      ? []
      : [{ ...row, endsOn, daysLeft: daysBetween(input.today, endsOn) }],
  );
  // The sort is stable, so an agreement stays before a client date of the same day on every page.
  rows.sort((a, b) => a.daysLeft - b.daysLeft);
  return { items: rows.slice(skip, take), total };
}

/** The dashboard alert for `caller`'s clients: how many contracts to renew, and the ones ending soonest. */
export async function contractsEnding(
  db: Db,
  caller: Caller,
  today: string,
  alertDays: number,
): Promise<ContractsEnding> {
  const { items, total } = await contractsToRenew(
    db,
    caller,
    { today, alertDays },
    { page: 1, pageSize: ALERT_LISTED },
  );
  return {
    withinDays: alertDays,
    total,
    items: items.map((row) => ({
      ...row.client,
      agreement: row.agreement,
      contractEndsOn: row.endsOn,
      daysLeft: row.daysLeft,
    })),
  };
}
