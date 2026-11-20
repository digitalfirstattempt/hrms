import { BadRequestException } from '@nestjs/common';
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
