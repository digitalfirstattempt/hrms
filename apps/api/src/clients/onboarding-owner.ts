import { BadRequestException } from '@nestjs/common';
import {
  NOT_JOINED_NEVER_FROM,
  STEP_BACK_FROM,
  STEP_BACK_TO,
  stageApprovalFrom,
  type Role,
  type Stage,
  type StageApproval,
} from '@fa/shared';
import { EVER_JOINED_SUBMISSION } from '../common/joined-joining.js';
import type { Prisma } from '../generated/prisma/client.js';

/** A person as the onboarding-owner rule reads them (T-1715, D-2191). */
export type OnboardingPerson = {
  id: string;
  role: string;
  reportsToId: string | null;
  archivedAt: Date | null;
};

/** The `OnboardingPerson` columns, as a Prisma select. */
export const ONBOARDING_PERSON = {
  id: true,
  role: true,
  reportsToId: true,
  archivedAt: true,
} satisfies Prisma.UserSelect;

export const NOT_AN_ONBOARDING_OWNER =
  "Choose the Owner, this client's Manager or a Team Lead under that Manager as the onboarding owner.";
export const NOT_A_DEFAULT_ONBOARDING_OWNER =
  'Choose an active Owner, Manager or Team Lead as the default onboarding owner.';

/** Roles that may be the agency's default onboarding owner; each client still checks `mayOwnOnboarding`. */
export const DEFAULT_ONBOARDING_ROLES = ['BOSS', 'MANAGER', 'TL'] as const;

/**
 * Whether `person` may be the onboarding owner of a client run by `managerId` (T-1715, D-2191): someone whose data scope
 * already reaches the client's placements, so the notice never shows a record they cannot open. That is an Owner, the
 * client's Manager, or a Team Lead reporting to that Manager (who reads the Manager's clients). Archived people never are.
 */
export function mayOwnOnboarding(
  person: OnboardingPerson,
  managerId: string,
): boolean {
  if (person.archivedAt) return false;
  if (person.role === 'BOSS' || person.id === managerId) return true;
  return person.role === 'TL' && person.reportsToId === managerId;
}

/**
 * Who is told as the onboarding owner of a client: its own named owner, else the agency's default, each only while
 * `mayOwnOnboarding` holds for the client, else the client's Manager (as before T-1715, D-1706).
 */
export function onboardingOwnerOf(
  managerId: string,
  named: OnboardingPerson | null,
  agencyDefault: OnboardingPerson | null,
): string {
  if (named && mayOwnOnboarding(named, managerId)) return named.id;
  if (agencyDefault && mayOwnOnboarding(agencyDefault, managerId)) {
    return agencyDefault.id;
  }
  return managerId;
}

/** 400 unless `userId` may own onboarding for a client run by `managerId` in the caller's agency. Null or left out passes. */
export async function assertMayOwnOnboarding(
  db: Pick<Prisma.TransactionClient, 'user'>,
  agencyId: string,
  userId: string | null | undefined,
  managerId: string,
): Promise<void> {
  if (!userId) return;
  const person = await db.user.findFirst({
    where: { id: userId, agencyId },
    select: { id: true, role: true, reportsToId: true, archivedAt: true },
  });
  if (!person || !mayOwnOnboarding(person, managerId)) {
    throw new BadRequestException(NOT_AN_ONBOARDING_OWNER);
  }
}

/** A client's columns `decidesOnboarding` reads, as a Prisma select (T-2240). */
export const ONBOARDING_CLIENT = {
  managerId: true,
  onboardingOwner: { select: ONBOARDING_PERSON },
  agency: { select: { onboardingOwner: { select: ONBOARDING_PERSON } } },
} satisfies Prisma.ClientSelect;

type OnboardingClient = Prisma.ClientGetPayload<{
  select: typeof ONBOARDING_CLIENT;
}>;

/**
 * Whether `caller` decides a joining's outcome at this client (T-2157, T-2240, D-22240): the Owner, the client's Manager
 * or its onboarding owner (`onboardingOwnerOf`). Only they confirm Joined or Not joined from Pending and write the final
 * remark (FLOW-036, FLOW-037).
 */
export function decidesOnboarding(
  caller: { id: string; role: string },
  client: OnboardingClient,
): boolean {
  if (caller.role === 'BOSS' || caller.id === client.managerId) return true;
  return (
    caller.id ===
    onboardingOwnerOf(
      client.managerId,
      client.onboardingOwner,
      client.agency.onboardingOwner,
    )
  );
}

/**
 * Whether `caller` confirms Joined at this client (T-2363, D-22363): only the Owner and the client's effective onboarding
 * owner (`onboardingOwnerOf`: the named owner, else the agency's default, else the client's Manager). Anyone else asks
 * the onboarding owner through a stage-change request. Not joined and the final remark keep `decidesOnboarding`.
 */
export function confirmsJoined(
  caller: { id: string; role: string },
  client: OnboardingClient,
): boolean {
  if (caller.role === 'BOSS') return true;
  return (
    caller.id ===
    onboardingOwnerOf(
      client.managerId,
      client.onboardingOwner,
      client.agency.onboardingOwner,
    )
  );
}

/**
 * Whether `caller` decides Selected and Dropped at this client (T-2516, D-22516): the Owner and the client's Manager, read
 * live from the client. Joined keeps `confirmsJoined` and a drop that records Not joined `decidesOnboarding`.
 */
export function decidesStage(
  caller: { id: string; role: string },
  client: { managerId: string },
): boolean {
  return caller.role === 'BOSS' || caller.id === client.managerId;
}

/**
 * Whom `caller` has to ask for this move at this client, null when it is theirs to make or decide (`stageApprovalFrom` in
 * `@fa/shared`, T-2516, D-22516). `hasJoining` = the submission has a joining row now,
 * `hasJoined` = a move to Joined is in its stage log (`JOINED_MOVES`, T-2541).
 */
export function approvalFor(
  caller: { id: string; role: Role },
  client: OnboardingClient,
  move: { from: Stage; to: Stage; hasJoining: boolean; hasJoined: boolean },
): StageApproval | null {
  return stageApprovalFrom(caller.role, move, {
    confirmsJoined: confirmsJoined(caller, client),
    decidesStage: decidesStage(caller, client),
  });
}

/**
 * The people `decidesOnboarding` lets decide besides the Owner, to tell them of a request (T-2513, D-22513): the client's
 * effective onboarding owner and its Manager, once when they are the same person.
 */
export function onboardingDeciderIds(client: OnboardingClient): string[] {
  const ownerId = onboardingOwnerOf(
    client.managerId,
    client.onboardingOwner,
    client.agency.onboardingOwner,
  );
  return [...new Set([ownerId, client.managerId])];
}

/**
 * The stage-change requests `isNotJoinedMove` (`@fa/shared`) is true for, as a `where` (T-2513, D-22513): to Dropped for a
 * candidate who has a joining date now but has not joined.
 */
export const NOT_JOINED_REQUEST = {
  toStage: 'DROPPED',
  fromStage: { notIn: [...NOT_JOINED_NEVER_FROM] },
  submission: { joining: { isNot: null } },
} satisfies Prisma.StageChangeRequestWhereInput;

/**
 * The stage-change requests `isRejoinMove` (`@fa/shared`) is true for, as a `where` (T-2541, D-22541): Dropped back to
 * Joined for a candidate who had joined.
 */
export const REJOIN_REQUEST = {
  fromStage: 'DROPPED',
  toStage: 'JOINED',
  submission: EVER_JOINED_SUBMISSION,
} satisfies Prisma.StageChangeRequestWhereInput;

/**
 * The requests the client's Manager decides (`CLIENT_MANAGER` of `stageApprovalFrom`), as a `where` (T-2516, D-22516): to
 * Selected or Dropped, except one that records Not joined, or a step back (`isStepBackMove`, T-2526, D-22523), from
 * Dropped only for a candidate who had joined (T-2547, D-22547).
 */
export const MANAGER_DECIDED_REQUEST = {
  OR: [
    { toStage: { in: ['SELECTED', 'DROPPED'] } },
    {
      fromStage: { in: [...STEP_BACK_FROM] },
      toStage: { in: [...STEP_BACK_TO] },
    },
    {
      fromStage: { in: ['DROPPED'] },
      toStage: { in: [...STEP_BACK_TO] },
      submission: EVER_JOINED_SUBMISSION,
    },
  ],
  NOT: NOT_JOINED_REQUEST,
} satisfies Prisma.StageChangeRequestWhereInput;

const NAMED_ONBOARDING_PERSON = {
  ...ONBOARDING_PERSON,
  name: true,
} satisfies Prisma.UserSelect;

/** `ONBOARDING_CLIENT` with names, so `joiningConfirmerOf` and `stageApproverOf` can say who decides (T-2363, T-2516). */
export const JOINING_CONFIRMER_CLIENT = {
  managerId: true,
  manager: { select: { id: true, name: true, archivedAt: true } },
  onboardingOwner: { select: NAMED_ONBOARDING_PERSON },
  agency: { select: { onboardingOwner: { select: NAMED_ONBOARDING_PERSON } } },
} satisfies Prisma.ClientSelect;

type JoiningConfirmerClient = Prisma.ClientGetPayload<{
  select: typeof JOINING_CONFIRMER_CLIENT;
}>;

/** The person who confirms Joined at this client (`onboardingOwnerOf`), with their name (T-2363, D-22363). */
export function joiningConfirmerOf(client: JoiningConfirmerClient): {
  id: string;
  name: string;
} {
  const id = onboardingOwnerOf(
    client.managerId,
    client.onboardingOwner,
    client.agency.onboardingOwner,
  );
  const person =
    [client.onboardingOwner, client.agency.onboardingOwner].find(
      (p) => p?.id === id,
    ) ?? client.manager;
  return { id: person.id, name: person.name };
}

/** The person asked for Selected and Dropped at this client: its Manager, or null (the Owner) when archived (T-2516, D-22516). */
export function stageApproverOf(
  client: Pick<JoiningConfirmerClient, 'manager'>,
): { id: string; name: string } | null {
  const { id, name, archivedAt } = client.manager;
  return archivedAt ? null : { id, name };
}

/**
 * The clients whose effective onboarding owner (`onboardingOwnerOf`) is `user`, as a Prisma `where` (T-2157, T-2363).
 * A Team Lead only ever owns clients of their own Manager and a Manager only their own (`mayOwnOnboarding`), so the
 * client's Manager is fixed and the validity check can be written as a filter: the named owner when it is `user`, else
 * the agency's default when it is `user` and the named owner is missing or not valid, else (a Manager only) the
 * fallback when neither is valid. Null for any other role: the Owner reaches every client already, and nobody else may
 * own onboarding.
 */
export function onboardingOwnedClients(user: {
  id: string;
  role: string;
  agencyId: string;
  reportsToId?: string | null;
}): Prisma.ClientWhereInput | null {
  const managerId =
    user.role === 'MANAGER'
      ? user.id
      : user.role === 'TL'
        ? user.reportsToId
        : null;
  if (!managerId) return null;
  // `mayOwnOnboarding` for a client run by `managerId`.
  const validOwner: Prisma.UserWhereInput = {
    archivedAt: null,
    OR: [
      { role: 'BOSS' },
      { id: managerId },
      { role: 'TL', reportsToId: managerId },
    ],
  };
  const namedNotValid: Prisma.ClientWhereInput = {
    OR: [{ onboardingOwnerId: null }, { onboardingOwner: { NOT: validOwner } }],
  };
  const owned: Prisma.ClientWhereInput[] = [
    { onboardingOwnerId: user.id },
    { AND: [namedNotValid, { agency: { onboardingOwnerId: user.id } }] },
  ];
  if (user.role === 'MANAGER') {
    owned.push({
      AND: [
        namedNotValid,
        {
          agency: {
            OR: [
              { onboardingOwnerId: null },
              { onboardingOwner: { NOT: validOwner } },
            ],
          },
        },
      ],
    });
  }
  return { agencyId: user.agencyId, managerId, OR: owned };
}

/**
 * The clients `user` decides joinings for (`decidesOnboarding`), as a Prisma `where` (T-2513, D-22513): a Manager every
 * client they manage, a Team Lead those whose onboarding they own (`onboardingOwnedClients`). Null for any other role: the
 * Owner decides everywhere, and nobody else may.
 */
export function onboardingDecidedClients(
  user: Parameters<typeof onboardingOwnedClients>[0],
): Prisma.ClientWhereInput | null {
  if (user.role === 'MANAGER') {
    return { agencyId: user.agencyId, managerId: user.id };
  }
  return onboardingOwnedClients(user);
}
