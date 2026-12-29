import {
  defaultRecordScope,
  hasRecordScope,
  isManager,
  MANAGER_ASSIGNABLE_ROLES,
  OWNER_ROLE,
  RECRUITING_ROLES,
  type RecordScope,
  type Stage,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { Prisma } from '../generated/prisma/client.js';
import { inAgency } from './agency.js';
import {
  NOT_JOINED_REQUEST,
  onboardingOwnedClients,
} from '../clients/onboarding-owner.js';
import { LIVE_SUBMISSION } from './live-submission.js';
import { putOnJob } from './vendor-row-lead.js';

/**
 * Data scope (T-103, D-010). Each builder returns the Prisma `where` that limits a model
 * to what the caller may see. Rules: `docs/data-model.md` → Data scope.
 *
 * - Compose with the caller's own filters: `where: { AND: [clientScope(user), { archivedAt: null }, filters] }`.
 *   The builders never filter `archivedAt`.
 * - A role with no access gets `NOTHING` (`{ id: { in: [] } }`), which matches no row, so
 *   reads fail closed. A role added to `Role` without a case here breaks the typecheck.
 * - Tenant (T-822, D-600): the roots (`users`, `clients`, `vendors`, `candidates`) are bound to the caller's
 *   agency with `inAgency`, in every case that would otherwise match them all; other models reach it through
 *   those roots. A new builder whose unrestricted case is `{}` must bind to a root the same way.
 * - A record outside the scope is a 404, not a 403 (`apps/api/CLAUDE.md` → Errors).
 */
type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'> &
  Partial<Pick<SessionUser, 'recordScope' | 'branch' | 'reportsToId'>>;
/** Client scopes also need the reporting line: a TL sees their Manager's clients. */
type ClientCaller = Pick<
  SessionUser,
  'id' | 'role' | 'reportsToId' | 'agencyId'
>;

/** Matches no row. Every model has a string `id`. */
const NOTHING = { id: { in: [] } } satisfies { id: { in: string[] } };

/** The caller and their direct reports (a TL's team, one level down `users.reportsToId`). */
function team(user: Caller): Prisma.UserWhereInput {
  return { OR: [{ id: user.id }, { reportsToId: user.id }] };
}

/**
 * Record-level access scope (T-865, D-591): how far a TL or Recruiter sees the candidates and submissions other
 * people own. `null` = the role's default (TL team, Recruiter own). Other roles have no record scope.
 */
export function effectiveRecordScope(user: Caller): RecordScope | null {
  if (!hasRecordScope(user.role)) return null;
  return user.recordScope ?? defaultRecordScope(user.role);
}

/**
 * Prisma's case-insensitive `equals` is an `ILIKE`, whose `%`, `_` and `\\` are live: escape them so a branch name
 * is only ever read as text (T-865, D-591).
 */
function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The owners whose records `user` sees through their record scope, as a filter on the owner (a `User`), or `null`
 * for "every owner". Fails closed to the caller alone when the data the level needs is missing: a BRANCH scope
 * without a branch, a Recruiter's TEAM without a reporting line. The branch term is bound to the caller's agency. A TL's team is their direct reports; a
 * Recruiter's team is the people who share their TL.
 */
export function recordOwnerFilter(user: Caller): Prisma.UserWhereInput | null {
  const level = effectiveRecordScope(user);
  switch (level) {
    case 'AGENCY':
      return null;
    case 'BRANCH':
      return user.branch
        ? {
            OR: [
              { id: user.id },
              {
                branch: {
                  equals: likeLiteral(user.branch),
                  mode: 'insensitive',
                },
                // A branch name is only unique inside an agency: another agency's 'Pune' is not this one (T-2430).
                ...inAgency(user),
              },
            ],
          }
        : { id: user.id };
    case 'TEAM':
      if (user.role === 'TL') return team(user);
      return user.reportsToId
        ? { OR: [{ id: user.id }, { reportsToId: user.reportsToId }] }
        : { id: user.id };
    case 'OWN':
    case null:
      return { id: user.id };
    default:
      return unknownLevel(level);
  }
}

/**
 * `recordOwnerFilter` as a `where` on a record that has an owner (a candidate or a submission): `{}` for the
 * whole agency, `{ ownerId }` for the caller alone, else a filter on the `owner` relation.
 */
function ownedByScope(
  user: Caller,
):
  | { ownerId: string }
  | { owner: Prisma.UserWhereInput }
  | Record<string, never> {
  const owners = recordOwnerFilter(user);
  if (!owners) return {};
  if (
    'id' in owners &&
    Object.keys(owners).length === 1 &&
    typeof owners.id === 'string'
  ) {
    return { ownerId: owners.id };
  }
  return { owner: owners };
}

function unknownLevel(level: never): never {
  throw new Error(`No record scope ${String(level)}.`);
}

function unknownRole(role: never): never {
  throw new Error(`No data scope for role ${String(role)}.`);
}

/** Requirements: Manager via client; TL and Recruiter via assignment. */
export function requirementScope(user: Caller): Prisma.RequirementWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { client: inAgency(user) };
    case 'MANAGER':
      return { client: { managerId: user.id } };
    case 'TL':
      return { assignments: { some: { user: team(user) } } };
    case 'RECRUITER':
      return { assignments: { some: { userId: user.id } } };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Which clients a caller may change (T-864, D-661): the Owner all, anyone else only the clients they manage
 * (`managerId` = themselves). Narrower than `clientScope`, which also lets Accounts, a TL and a Recruiter read. A
 * permission grant lets a person call a write route; it never widens this scope.
 */
export function clientWriteScope(user: Caller): Prisma.ClientWhereInput {
  return user.role === OWNER_ROLE ? inAgency(user) : { managerId: user.id };
}

/**
 * Clients (D-016): Manager by `managerId` (the Owner may also run clients, and sees all anyway);
 * Accounts sees all. A TL sees their own Manager's clients (`managerId` = the TL's
 * `reportsToId`, T-207) plus, like a Recruiter, the clients of requirements they can see.
 * Accounts and TL are read-only: write routes leave them out of `@Roles`.
 */
export function clientScope(user: ClientCaller): Prisma.ClientWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return inAgency(user);
    case 'MANAGER':
      return { managerId: user.id };
    case 'TL': {
      const viaRequirements = {
        requirements: { some: requirementScope(user) },
      };
      return user.reportsToId
        ? { OR: [{ managerId: user.reportsToId }, viaRequirements] }
        : viaRequirements;
    }
    case 'RECRUITER':
      return { requirements: { some: requirementScope(user) } };
    default:
      return unknownRole(user.role);
  }
}

/** Client contacts follow their client (T-201). */
export function clientContactScope(
  user: ClientCaller,
): Prisma.ClientContactWhereInput {
  return { client: clientScope(user) };
}

/**
 * The clients whose agreements the caller may read (T-832, D-227): the Owner and Accounts all; a
 * Manager those they run; a TL their own Manager's clients (not the ones they only reach through
 * requirements); a Recruiter none. Writes are a route rule (Owner, Manager), not a scope.
 */
export function agreementClientScope(
  user: ClientCaller,
): Prisma.ClientWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return inAgency(user);
    case 'MANAGER':
      return { managerId: user.id };
    case 'TL':
      return user.reportsToId ? { managerId: user.reportsToId } : NOTHING;
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** Client agreements follow their client's `agreementClientScope`. */
export function clientAgreementScope(
  user: ClientCaller,
): Prisma.ClientAgreementWhereInput {
  return { client: agreementClientScope(user) };
}

/**
 * The clients whose employee deployments the caller may read (T-897, D-271): the Owner and Accounts all
 * (Accounts read-only, a route rule); a Manager those they run; TL and Recruiter none, even though a TL
 * may read the client.
 */
export function deploymentClientScope(user: Caller): Prisma.ClientWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return inAgency(user);
    case 'MANAGER':
      return { managerId: user.id };
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** Deployments follow their client's `deploymentClientScope`. */
export function employeeDeploymentScope(
  user: Caller,
): Prisma.EmployeeDeploymentWhereInput {
  return { client: deploymentClientScope(user) };
}

/** Timesheets follow their deployment's scope (T-898, D-310). */
export function deploymentTimesheetScope(
  user: Caller,
): Prisma.DeploymentTimesheetWhereInput {
  return { deployment: employeeDeploymentScope(user) };
}

/**
 * The clients whose escalations the caller may see or act on (T-784, D-115): the Owner all; a Manager
 * those they run (same rule as `clientScope`); TL, Recruiter and Accounts none, even though they may
 * read the client.
 */
export function escalationClientScope(user: Caller): Prisma.ClientWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return { managerId: user.id };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** Client escalations follow their client's `escalationClientScope`. */
export function clientEscalationScope(
  user: Caller,
): Prisma.ClientEscalationWhereInput {
  return { client: escalationClientScope(user) };
}

/**
 * Scheduled report emails (T-811): the Owner all; a Manager only their own; everyone else none. A schedule is
 * built with its owner's data scope when it runs, so a Manager never sees or changes another person's.
 */
export function scheduledReportScope(
  user: Caller,
): Prisma.ScheduledReportWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return { ownerId: user.id };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Saved report filters (T-1909, D-1909): private to the person who saved them, the Owner's included. Every role gets the
 * same own-only reach; a role with no report simply has none saved.
 */
export function savedReportFilterScope(
  user: Caller,
): Prisma.SavedReportFilterWhereInput {
  return { ownerId: user.id, ...inAgency(user) };
}

/**
 * Saved builder reports (T-2300, D-22300): private to the person who saved them, like saved filters. Whether the
 * caller may still use the builder is the route's permission; the saved row only ever opens for its owner.
 */
export function savedBuilderReportScope(
  user: Caller,
): Prisma.SavedBuilderReportWhereInput {
  return { ownerId: user.id, ...inAgency(user) };
}

/** Candidates staff added, and those a vendor sent (`candidates.vendorId`). */
const FROM_STAFF = { vendorId: null } satisfies Prisma.CandidateWhereInput;
const FROM_VENDOR = {
  vendorId: { not: null },
} satisfies Prisma.CandidateWhereInput;

/**
 * Submissions as the totals count them (T-2486a, D-22486a): Manager via requirement → client; TL and Recruiter by
 * owner through their record scope, vendor rows included. Dashboards, reports and analytics take this builder and its
 * followers (`interviewTotalsScope`, `joiningTotalsScope`, `stageChangeTotalsScope`, `candidateTotalsScope`), so hiding
 * a vendor's candidate never changes a number. Counts only: a query that returns rows, names, codes or ids takes
 * `submissionScope`.
 */
export function submissionTotalsScope(
  user: Caller,
): Prisma.SubmissionWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { requirement: { client: inAgency(user) } };
    case 'MANAGER':
      return { requirement: { client: { managerId: user.id } } };
    case 'TL':
    case 'RECRUITER': {
      const owned = ownedByScope(user);
      // The whole agency (record scope AGENCY): bound to the agency through the client, never an unbound {} that would
      // match every agency's submissions (D-600).
      if (Object.keys(owned).length === 0) {
        return { requirement: { client: inAgency(user) } };
      }
      return owned;
    }
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Submissions a caller reads: Manager via requirement → client; a TL or Recruiter the staff rows their record scope
 * reaches, and a vendor's row only as its recruiter or when put on its job (`partnerSubmissionScope`, T-2486a, D-22486a):
 * neither a TL's team nor a wider record scope reaches a vendor's row. Interviews, joinings, offer letters, Lineups, the
 * client tracker and every other list follow it.
 */
export function submissionScope(user: Caller): Prisma.SubmissionWhereInput {
  if (!hasRecordScope(user.role)) return submissionTotalsScope(user);
  return staffOrVendorRows(
    submissionTotalsScope(user),
    partnerSubmissionScope(user),
  );
}

/** Staff rows in `staff` plus vendor rows in `vendor`; each side is `AND`ed with its origin, so neither widens the other. */
function staffOrVendorRows(
  staff: Prisma.SubmissionWhereInput,
  vendor: Prisma.SubmissionWhereInput,
): Prisma.SubmissionWhereInput {
  return {
    OR: [
      { AND: [{ candidate: FROM_STAFF }, staff] },
      { AND: [{ candidate: FROM_VENDOR }, vendor] },
    ],
  };
}

/**
 * Vendor submissions as the Partner applications tab lists them (T-2359, D-22359; narrowed by T-2486, D-22486): only
 * the Owner, the owning vendor (portal, `vendorCandidateScope`), the row's recruiter (`ownerId`), the recruiters put on
 * the requirement (`putOnJob`: `requirement_assignments` less an active temporary cover, T-2483, D-22483), the vendor's Manager
 * (`vendor.ownerId`, mirroring `candidateScope`, T-2338a) and the client's Manager. A TL's team and a wider record
 * scope (TEAM, BRANCH, AGENCY) do not reach a partner row. For a TL or Recruiter it is also the vendor half of
 * `submissionScope` (T-2486a, D-22486a). The Manager's vendor term is for this tab, logging a call and opening the row
 * read only (`SubmissionsService.readable`, T-2494, D-22494); it is in no plain or write scope. The vendor is in the
 * Manager's agency; the assignment term is bound to the caller's agency through the job's client.
 */
export function partnerSubmissionScope(
  user: Caller,
): Prisma.SubmissionWhereInput {
  switch (user.role) {
    case 'MANAGER':
      return {
        OR: [
          { requirement: { client: { managerId: user.id } } },
          { candidate: { vendor: { ownerId: user.id } } },
        ],
      };
    case 'TL':
    case 'RECRUITER':
      return {
        OR: [
          { ownerId: user.id },
          {
            requirement: {
              ...putOnJob(user.id),
              client: inAgency(user),
            },
          },
        ],
      };
    case 'BOSS':
    case 'ACCOUNTS':
      return submissionScope(user);
    default:
      return unknownRole(user.role);
  }
}

/**
 * Candidates as the totals count them (T-2486a, D-22486a), the twin of `submissionTotalsScope`: counts only. A TL or
 * Recruiter by the candidate's owner: self, or the owners their record scope reaches (`recordOwnerFilter`, T-865); at the
 * AGENCY level every candidate of the agency (`inAgency`). Other roles as `candidateScope`.
 */
export function candidateTotalsScope(user: Caller): Prisma.CandidateWhereInput {
  if (!hasRecordScope(user.role)) return candidateScope(user);
  const owned = ownedByScope(user);
  // The whole agency (record scope AGENCY): bound to the agency, never an unbound {} (CH-10, T-2430).
  return Object.keys(owned).length === 0 ? inAgency(user) : owned;
}

/**
 * Candidates. A TL or Recruiter sees a candidate staff added through its owner (`candidateTotalsScope`; CH-10, T-2430).
 * A Recruiter also reads one someone else owns while they own a live submission on it (`submissions.ownerId`, T-2529,
 * D-22523 line 7), at every record scope; a TL does not. A vendor's
 * candidate they see only as its owner or through a live submission `partnerSubmissionScope` gives them (its recruiter, or
 * put on its job): a TL's team and a wider record scope do not reach it (T-2486a, D-22486a).
 * A Manager still reads their own candidates and those on a submission to their clients' jobs, and also reads the candidates of the vendors they own
 * (`vendor.ownerId`, T-2338a, D-22338a), even one owned by the mapped recruiter and not yet put forward; the
 * vendor is in the Manager's agency, so the term stays agency-bound. Read only: `candidateWriteScope` leaves it and the
 * Recruiter's submission term out, so never take this scope as permission to change a candidate.
 */
export function candidateScope(user: Caller): Prisma.CandidateWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return {
        OR: [...managerCandidateTerms(user), { vendor: { ownerId: user.id } }],
      };
    case 'TL':
      return { OR: heldCandidateTerms(user) };
    case 'RECRUITER':
      return {
        OR: [
          ...heldCandidateTerms(user),
          {
            AND: [
              FROM_STAFF,
              {
                submissions: {
                  some: { AND: [LIVE_SUBMISSION, { ownerId: user.id }] },
                },
              },
            ],
          },
        ],
      };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * A vendor's candidates while they are on no job (T-2543, D-22543), the twin of `partnerSubmissionScope` for a candidate
 * without a submission: the Owner, the vendor's Manager, and whoever owns the candidate or is credited for it
 * (`vendorRecruiterId`). A TL's team and a wider record scope do not reach it; Accounts gets nothing. The caller adds "not
 * archived" and "no live submission" itself. It opens the list and the call log only, never an edit: that stays with
 * `candidateWriteScope`.
 */
export function partnerCandidateScope(
  user: Caller,
): Prisma.CandidateWhereInput {
  const held: Prisma.CandidateWhereInput[] = [
    { ownerId: user.id },
    { vendorRecruiterId: user.id },
  ];
  const bound = [inAgency(user), FROM_VENDOR];
  switch (user.role) {
    case 'BOSS':
      return { AND: bound };
    case 'MANAGER':
      return {
        AND: [...bound, { OR: [...held, { vendor: { ownerId: user.id } }] }],
      };
    case 'TL':
    case 'RECRUITER':
      return { AND: [...bound, { OR: held }] };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** A TL's or Recruiter's staff candidates by owner and the vendor candidates of D-22486a. */
function heldCandidateTerms(user: Caller): Prisma.CandidateWhereInput[] {
  return [
    { AND: [FROM_STAFF, candidateTotalsScope(user)] },
    {
      AND: [
        FROM_VENDOR,
        {
          OR: [
            { ownerId: user.id },
            {
              submissions: {
                some: { AND: [LIVE_SUBMISSION, partnerSubmissionScope(user)] },
              },
            },
          ],
        },
      ],
    },
  ];
}

/**
 * Candidates to call again (the re-engagement list): `candidateScope` without a Recruiter's submission on someone else's
 * candidate (T-2529), whom they may read but not contact.
 */
export function reengagementCandidateScope(
  user: Caller,
): Prisma.CandidateWhereInput {
  if (!hasRecordScope(user.role)) return candidateScope(user);
  return { OR: heldCandidateTerms(user) };
}

/** A Manager's own candidates and those on a submission to their clients' jobs: the part of the read scope they may change. */
function managerCandidateTerms(user: Caller): Prisma.CandidateWhereInput[] {
  return [
    { ownerId: user.id },
    { submissions: { some: submissionScope(user) } },
  ];
}

/**
 * Write scopes (T-865, D-591): the record scope level widens what a TL or Recruiter reads, never what they change.
 * Every builder below is the read builder with the role's default level (TL team, Recruiter own), whatever is
 * configured. Use them for edits, notes, new submissions, stage and interview changes; use the plain builder
 * for reads. Other roles have no record scope, so for them a write scope equals the read scope, except a Manager's
 * candidates: the vendor term (T-2338a, D-22338a) is read only, so the mapped recruiter keeps working the candidate.
 *
 * A vendor's submission is written by the people who read it: its own recruiter and those put on its job, who move it
 * forward and book its interviews (T-2518, D-22518); never by that recruiter's TL as such (T-2486a, D-22486a). The
 * candidate itself is still written only by its owner. Neither changes who is credited (`ownerId`).
 */
function atDefaultReach(user: Caller): Caller {
  return { ...user, recordScope: null };
}

export function submissionWriteScope(
  user: Caller,
): Prisma.SubmissionWhereInput {
  return submissionScope(atDefaultReach(user));
}

export function candidateWriteScope(user: Caller): Prisma.CandidateWhereInput {
  if (isManager(user.role)) return { OR: managerCandidateTerms(user) };
  if (!hasRecordScope(user.role)) return candidateScope(user);
  return {
    OR: [
      { AND: [FROM_STAFF, candidateTotalsScope(atDefaultReach(user))] },
      { AND: [FROM_VENDOR, { ownerId: user.id }] },
    ],
  };
}

/**
 * The vendor's candidates a mapped recruiter or TL is credited for when the vendor puts them forward (T-2338, D-22338):
 * their own or, for a TL, one of their team's. It decides who owns the new submission, so who is paid; it opens nothing to
 * anyone. Kept apart from `candidateWriteScope` so hiding a vendor's candidate never moves the credit (T-2486a, D-22486a).
 */
export function candidateCreditScope(user: Caller): Prisma.CandidateWhereInput {
  return candidateTotalsScope(atDefaultReach(user));
}

/**
 * Users the caller may edit, move or archive (T-401). Every signed-in user may *read* the
 * directory and org tree, so reads need no builder. Owner: everyone. Manager: the team leads
 * and recruiters in the reporting chain below them (their direct reports and their reports'
 * reports); never themselves, other Managers, Accounts or the Owner. Others: nobody.
 */
export function userEditScope(user: Caller): Prisma.UserWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return {
        role: { in: [...MANAGER_ASSIGNABLE_ROLES] },
        OR: [{ reportsToId: user.id }, { reportsTo: { reportsToId: user.id } }],
      };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Expenses (T-503), by who logged them. Owner and Accounts (finance) see all; a Manager their
 * own and their direct reports' (Accounts reports to a Manager); TL and Recruiter none.
 * Who may approve is a separate rule: `canDecideExpense` in the expenses service.
 */
export function expenseScope(user: Caller): Prisma.ExpenseWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return { submittedBy: inAgency(user) };
    case 'MANAGER':
      return { submittedBy: team(user) };
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Payslips (T-504, D-027) show salaries, so they follow the salary rule (D-014): the Owner and
 * Accounts see every payslip; everyone else none here; their own come through `ownPayslipScope` while the `payslip.selfService` setting is on (T-508).
 */
export function payslipScope(user: Caller): Prisma.PayslipWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return { user: inAgency(user) };
    case 'MANAGER':
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** Final settlements as pay: the same readers as payslips, whoever's client the deployment was at (D-22508b). */
export function settlementScope(
  user: Caller,
): Prisma.DeploymentSettlementWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return { user: inAgency(user) };
    case 'MANAGER':
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * A caller's own payslips (T-508, D-027, D-072): the rows `payslipScope` hides from non-finance roles
 * that the `payslip.selfService` setting opens to their owner. The caller's id comes from the session.
 */
export function ownPayslipScope(user: Caller): Prisma.PayslipWhereInput {
  return { userId: user.id };
}

/**
 * The clients whose invoices a caller may see (T-501, D-038): the Owner and Accounts (finance)
 * all of them, a Manager the clients they manage (read only). TL and Recruiter none.
 */
export function invoiceClientScope(user: Caller): Prisma.ClientWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return inAgency(user);
    case 'MANAGER':
      return { managerId: user.id };
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * `invoiceClientScope` as a SQL condition on a `clients` row aliased `c`, for the one list Prisma
 * cannot order: the billable list (T-519, D-070). The same cases as `invoiceClientScope`; change
 * both together. The matrix spec runs the two against the same rows.
 */
export function invoiceClientSql(user: Caller): Prisma.Sql {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return Prisma.sql`c."agencyId" = ${user.agencyId}`;
    case 'MANAGER':
      return Prisma.sql`c."managerId" = ${user.id}`;
    case 'TL':
    case 'RECRUITER':
      return Prisma.sql`FALSE`;
    default:
      return unknownRole(user.role);
  }
}

/** Invoices follow their client (`invoiceClientScope`). */
export function invoiceScope(user: Caller): Prisma.InvoiceWhereInput {
  return { client: invoiceClientScope(user) };
}

/** Invoice drafts follow their client (`invoiceClientScope`, T-856, D-252). */
export function invoiceDraftScope(user: Caller): Prisma.InvoiceDraftWhereInput {
  return { client: invoiceClientScope(user) };
}

/** Client deposits and advances follow their client (`invoiceClientScope`, T-907, D-312): Owner and Accounts all, a Manager their own clients, nobody else. */
export function clientDepositScope(
  user: Caller,
): Prisma.ClientDepositWhereInput {
  return { client: invoiceClientScope(user) };
}

/** Payments follow their invoice (`invoiceScope`, T-502, D-039). */
export function paymentScope(user: Caller): Prisma.PaymentWhereInput {
  return { invoice: invoiceScope(user) };
}

/** Receipts follow their client (`invoiceClientScope`, T-859, D-243). */
export function receiptScope(user: Caller): Prisma.ReceiptWhereInput {
  return { client: invoiceClientScope(user) };
}

/**
 * The submissions finance may bill (T-513, D-052: a candidate of a client billed per selection has
 * no joining to point at), by the client they were placed with. A finance-only view:
 * `submissionScope` is unchanged and still gives Accounts no submissions.
 */
export function billableSubmissionScope(
  user: Caller,
): Prisma.SubmissionWhereInput {
  return { requirement: { client: invoiceClientScope(user) } };
}

/**
 * The joinings finance may bill (T-501, D-038), by the client they were placed with. A finance-only
 * view: `joiningScope` is unchanged and still gives Accounts no joinings (D-037).
 */
export function billableJoiningScope(user: Caller): Prisma.JoiningWhereInput {
  return { submission: billableSubmissionScope(user) };
}

/**
 * People a caller tracks for policy acknowledgements (T-775, D-108). Policies themselves are
 * company-wide, so only the list of who still owes a tick is scoped. The Owner: everyone. A Manager:
 * their reporting chain, their direct reports (TLs, Recruiters, Accounts) and those people's reports;
 * never themselves or other Managers. Others: nobody.
 */
export function policyAudienceScope(user: Caller): Prisma.UserWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return {
        OR: [{ reportsToId: user.id }, { reportsTo: { reportsToId: user.id } }],
      };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Announcements a caller may read (T-404, D-018). The audience follows the author: the Owner's
 * posts reach everyone; anyone else's reach the people up to two levels below them
 * (a TL's recruiters; a Manager's TLs, their recruiters and Accounts). So a caller sees posts by
 * the Owner, by themselves, by their manager and by their manager's manager. The Owner sees all.
 */
export function announcementScope(user: Caller): Prisma.AnnouncementWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { createdBy: inAgency(user) };
    case 'MANAGER':
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return {
        OR: [
          { createdById: user.id },
          // The Owner of the caller's own agency only: another agency's Owner posts are never read (D-600).
          { createdBy: { role: OWNER_ROLE, ...inAgency(user) } },
          { createdBy: { reports: { some: { id: user.id } } } },
          {
            createdBy: {
              reports: { some: { reports: { some: { id: user.id } } } },
            },
          },
        ],
      };
    default:
      return unknownRole(user.role);
  }
}

/**
 * Chat messages (T-812, D-149) of one conversation: the company channel (`peerId` null) is read by every role;
 * a direct conversation only by its two people, so the Owner has no extra reach into it. Not a role scope:
 * the caller's own id decides. `ChatService.unread` repeats the rule in SQL (the one query Prisma can't write):
 * change both together.
 */
export function chatMessageScope(
  user: Caller,
  peerId: string | null,
): Prisma.ChatMessageWhereInput {
  // The channel has no root of its own: a message belongs to the agency of its sender, so one agency's channel is
  // never read, written or counted by another (T-822, D-600). `ChatService` repeats this in SQL.
  if (peerId === null) return { recipientId: null, sender: inAgency(user) };
  return {
    sender: inAgency(user),
    recipient: inAgency(user),
    OR: [
      { senderId: user.id, recipientId: peerId },
      { senderId: peerId, recipientId: user.id },
    ],
  };
}

/**
 * The people a broadcast notice by `author` goes to (T-804): those who report up to them, never everyone by
 * address. The Owner's reach three levels down (a Manager, their TLs and Recruiters and Accounts), which is
 * everyone else, as only the Owner has no manager (D-010); anyone else's the two levels below them, the same
 * reach as `announcementScope` and `policyAudienceScope` read from the other side. Used by announcements and
 * policies, so the two cannot reach different people.
 */
export function reportingAudience(author: Caller): Prisma.UserWhereInput {
  const below = [
    { reportsToId: author.id },
    { reportsTo: { reportsToId: author.id } },
  ];
  if (author.role !== OWNER_ROLE) return { OR: below };
  return {
    OR: [...below, { reportsTo: { reportsTo: { reportsToId: author.id } } }],
  };
}

/**
 * Daily feedback (T-404), for reading and reviewing (T-412): a Recruiter their own; a TL their
 * team's; a Manager the chain below them (reports and reports' reports); the Owner all. Accounts none.
 */
export function dailyFeedbackScope(
  user: Caller,
): Prisma.DailyFeedbackWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { author: inAgency(user) };
    case 'MANAGER':
      return {
        author: {
          OR: [
            { reportsToId: user.id },
            { reportsTo: { reportsToId: user.id } },
          ],
        },
      };
    case 'TL':
      return { author: team(user) };
    case 'RECRUITER':
      return { authorId: user.id };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * People the caller may give tasks to or invite to meetings, and whose tasks and meetings they
 * see (T-403, D-019). Only roles that can open Tasks (Owner, Manager, TL, Recruiter). Owner:
 * all of them. Manager: self and the TLs and recruiters in the chain below them (as
 * `userEditScope`). TL: self and their direct reports. Recruiter: self. Accounts: nobody.
 * Services add the `archivedAt` filter.
 */
export function peopleScope(user: Caller): Prisma.UserWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { ...inAgency(user), role: { in: [...RECRUITING_ROLES] } };
    case 'MANAGER':
      return {
        OR: [
          { id: user.id },
          {
            role: { in: [...MANAGER_ASSIGNABLE_ROLES] },
            OR: [
              { reportsToId: user.id },
              { reportsTo: { reportsToId: user.id } },
            ],
          },
        ],
      };
    case 'TL':
      return team(user);
    case 'RECRUITER':
      return { id: user.id };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Performance rewards (T-405, D-055), for reading: the Owner all; a Manager and a TL the rewards of
 * people in their `peopleScope`; a Recruiter their own. Accounts none. Who may give or withdraw one
 * is `canGrantRewards` and the recipient rules in `RewardsService`, not this.
 */
export function rewardScope(user: Caller): Prisma.PerformanceRewardWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { recipient: inAgency(user) };
    case 'MANAGER':
    case 'TL':
      return { recipient: peopleScope(user) };
    case 'RECRUITER':
      return { recipientId: user.id };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Incentive rules (T-783, D-119), for reading and writing: the Owner all; a Manager the rules the
 * Owner made and their own (never another Manager's); everyone else none. A Manager may not edit
 * an Owner's rule: that is `IncentiveRulesService`, not this.
 */
export function incentiveRuleScope(
  user: Caller,
): Prisma.IncentiveRuleWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return {
        ...inAgency(user),
        OR: [{ createdById: user.id }, { createdBy: { role: 'BOSS' } }],
      };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Incentives (T-783, D-119), for reading: the Owner all; a Manager and a TL the incentives of
 * people in their `peopleScope` (a TL: themselves and their team); a Recruiter their own; Accounts
 * the incentives that are approved or paid (what they may pay), never a pending one.
 */
export function incentiveScope(user: Caller): Prisma.IncentiveWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { recipient: inAgency(user) };
    case 'MANAGER':
    case 'TL':
      return { recipient: peopleScope(user) };
    case 'RECRUITER':
      return { recipientId: user.id };
    case 'ACCOUNTS':
      return {
        recipient: inAgency(user),
        status: { in: ['APPROVED', 'PAID'] },
      };
    default:
      return unknownRole(user.role);
  }
}

/** Tasks: the Owner sees all; others the tasks they created or whose assignee is in `peopleScope`. */
export function taskScope(user: Caller): Prisma.TaskWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { assignee: inAgency(user) };
    case 'MANAGER':
    case 'TL':
    case 'RECRUITER':
      return {
        OR: [{ createdById: user.id }, { assignee: peopleScope(user) }],
      };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** Meetings: the Owner sees all; others the ones they attend or whose organiser is in `peopleScope`. */
export function meetingScope(user: Caller): Prisma.MeetingWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { organizer: inAgency(user) };
    case 'MANAGER':
    case 'TL':
    case 'RECRUITER':
      return {
        OR: [
          { attendees: { some: { userId: user.id } } },
          { organizer: peopleScope(user) },
        ],
      };
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Leads (T-306, D-031), by who added them (`ownerId`). Only the roles that open Leads: the Owner
 * all; a Manager their own and those of the chain below them (reports and reports' reports); a
 * TL their team's. Recruiter and Accounts none.
 */
export function leadScope(user: Caller): Prisma.LeadWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { owner: inAgency(user) };
    case 'MANAGER':
      return {
        owner: {
          OR: [
            { id: user.id },
            { reportsToId: user.id },
            { reportsTo: { reportsToId: user.id } },
          ],
        },
      };
    case 'TL':
      return { owner: team(user) };
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Team Lead data log rows (T-795, D-129), by their owner: the Owner all; a Manager their own and
 * those of the chain below them (reports and reports' reports, as `leadScope`); a TL only their
 * own, not their team's. Recruiter and Accounts none. Only a TL writes, so a Manager's or the
 * Owner's read is of the Team Leads' rows.
 */
export function dataLogScope(user: Caller): Prisma.DataLogEntryWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { owner: inAgency(user) };
    case 'MANAGER':
      return {
        owner: {
          OR: [
            { id: user.id },
            { reportsToId: user.id },
            { reportsTo: { reportsToId: user.id } },
          ],
        },
      };
    case 'TL':
      return { ownerId: user.id };
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Vendors (T-307, D-040), by the staff member who manages them (`ownerId`): the Owner and Accounts
 * (read-only; write routes leave Accounts out of `@Roles`) see all; a Manager their own; TL and
 * Recruiter none (they can't open Vendors).
 */
export function vendorScope(user: Caller): Prisma.VendorWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return inAgency(user);
    case 'MANAGER':
      return { ownerId: user.id };
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * `vendorScope` as a SQL condition on the `vendors` table's own columns, for the one query Prisma
 * cannot write: the vendor performance page sorted by a computed number (T-707, D-071). Same cases
 * as `vendorScope`; change both together (e2e compares their rows for every role).
 */
export function vendorScopeSql(user: Caller): Prisma.Sql {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return Prisma.sql`"agencyId" = ${user.agencyId}`;
    case 'MANAGER':
      return Prisma.sql`"ownerId" = ${user.id}`;
    case 'TL':
    case 'RECRUITER':
      return Prisma.sql`FALSE`;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Vendor payouts (T-702, D-100): the Owner and Accounts see every payout, a Manager the payouts of
 * the vendors they manage (`vendorScope`, so it moves with the vendor's manager), a TL and a
 * Recruiter none. Writes (T-514) are Owner and Accounts only, a separate rule in the service.
 */
export function vendorPayoutScope(user: Caller): Prisma.VendorPayoutWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'ACCOUNTS':
      return { vendor: inAgency(user) };
    case 'MANAGER':
      return { vendor: { ownerId: user.id } };
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * The payouts of one vendor, for the vendor portal (T-702, D-100). Like `vendorCandidateScope`,
 * the caller is the signed-in vendor: the id comes from the vendor session
 * (`@CurrentVendor()`), never from the request.
 */
export function vendorPayoutPortalScope(
  vendorId: string,
): Prisma.VendorPayoutWhereInput {
  return { vendorId };
}

/**
 * Vendor support tickets (T-884, D-219): the Owner sees every ticket, a Manager the tickets of the
 * vendors they manage (`vendorScope`, so it moves with the vendor's manager), Accounts only payout
 * tickets, a TL and a Recruiter none. A vendor reads its own through `vendorTicketPortalScope`.
 */
export function vendorTicketScope(user: Caller): Prisma.VendorTicketWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { vendor: inAgency(user) };
    case 'MANAGER':
      return { vendor: { ownerId: user.id } };
    case 'ACCOUNTS':
      return { vendor: inAgency(user), kind: 'PAYOUT' };
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** One vendor's own tickets: the vendor id comes from the vendor session, never from the request. */
export function vendorTicketPortalScope(
  vendorId: string,
): Prisma.VendorTicketWhereInput {
  return { vendorId };
}

/**
 * Vendor document requests (T-877, D-333): a request follows its vendor, so staff see the requests of the vendors
 * `vendorScope` lets them see (Owner and Accounts all, a Manager their own, others none).
 */
export function vendorDocRequestScope(
  user: Caller,
): Prisma.VendorDocumentRequestWhereInput {
  return { vendor: vendorScope(user) };
}

/** A vendor's own document requests. The id is the signed-in vendor's, never from the request. */
export function vendorDocRequestPortalScope(
  vendorId: string,
): Prisma.VendorDocumentRequestWhereInput {
  return { vendorId };
}

/**
 * The candidates one vendor submitted (T-701, D-040). The caller is the signed-in vendor, not a
 * staff user, so it is not a role case: the vendor id comes from the vendor session
 * (`@CurrentVendor()`), never from the request. Compose with `{ archivedAt: null }` like the others.
 */
export function vendorCandidateScope(vendor: {
  id: string;
  userId: string;
  isMain: boolean;
}): Prisma.CandidateWhereInput {
  // A recruiter seat (T-886, D-369) sees only what it added itself; the main login sees the vendor's all.
  return vendor.isMain
    ? vendorWideCandidateScope(vendor.id)
    : { vendorId: vendor.id, submittedByVendorUserId: vendor.userId };
}

/**
 * `vendorCandidateScope` as a SQL condition on the `candidates` table aliased `c`, for the stage breakdown Prisma cannot
 * group (T-2375d). Same cases as `vendorCandidateScope`; change both together.
 */
export function vendorCandidateScopeSql(vendor: {
  id: string;
  userId: string;
  isMain: boolean;
}): Prisma.Sql {
  return vendor.isMain
    ? Prisma.sql`c."vendorId" = ${vendor.id}`
    : Prisma.sql`c."vendorId" = ${vendor.id} AND c."submittedByVendorUserId" = ${vendor.userId}`;
}

/**
 * Every candidate of one vendor, whichever of its logins added it. For portal code that only the
 * main login reaches (tickets, D-370); a route a seat can use takes `vendorCandidateScope`.
 */
export function vendorWideCandidateScope(
  vendorId: string,
): Prisma.CandidateWhereInput {
  return { vendorId };
}

/**
 * The requirements one vendor may see (T-705, D-051; T-848, D-210): those shared with it and those
 * the agency published to every vendor. Like `vendorCandidateScope`, the caller is the signed-in
 * vendor, not a staff user: the vendor id comes from the vendor session (`@CurrentVendor()`),
 * never from the request. A vendor sees a requirement only through this builder; compose it with
 * `{ archivedAt: null, status: 'OPEN' }` as the portal service does.
 */
export function vendorRequirementScope(vendor: {
  id: string;
  agencyId: string;
}): Prisma.RequirementWhereInput {
  // A job published to every vendor is published to the vendors of its own agency only (T-822, D-600).
  return {
    AND: [
      { client: inAgency(vendor) },
      {
        OR: [
          { vendorAssignments: { some: { vendorId: vendor.id } } },
          { publishedToVendors: true },
        ],
      },
    ],
  };
}

/**
 * Vendor broadcasts (T-890, D-301): the Owner sees all, a Manager the broadcasts about jobs of the
 * clients they manage (`requirementScope`), everyone else none. Sending also needs the vendors in
 * `vendorScope`, a separate check in the service.
 */
export function vendorBroadcastScope(
  user: Caller,
): Prisma.VendorBroadcastWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'MANAGER':
      return { requirement: requirementScope(user) };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Client onboarding links (T-830, D-324): the Owner sees all, a Manager the links they issued,
 * everyone else none. The public intake never uses a scope: it reads one link by its token.
 */
export function clientOnboardingInviteScope(
  user: Caller,
): Prisma.ClientOnboardingInviteWhereInput {
  switch (user.role) {
    case 'BOSS':
      return { createdBy: inAgency(user) };
    case 'MANAGER':
      return { createdById: user.id };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Vendor registration links (T-1905, D-1930): the Owner sees every link of the agency, a Manager the links they
 * issued or that name them as manager, everyone else none. The public registration reads one link by its token.
 */
export function vendorRegistrationLinkScope(
  user: Caller,
): Prisma.VendorRegistrationLinkWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return {
        ...inAgency(user),
        OR: [{ createdById: user.id }, { ownerId: user.id }],
      };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/** Client onboarding submissions follow the link they came through (T-830, D-324). */
export function clientOnboardingScope(
  user: Caller,
): Prisma.ClientOnboardingSubmissionWhereInput {
  switch (user.role) {
    case 'BOSS':
    case 'MANAGER':
      return { invite: clientOnboardingInviteScope(user) };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Whose attendance and leave a caller sees (T-402, D-033). Everyone sees their own. A TL also their
 * direct reports; a Manager the chain below them (their reports, Accounts included, and their
 * reports' reports); the Owner everyone. Who may approve leave is a separate rule:
 * `canDecideLeave` in the leaves service. Services add the `archivedAt` filter for people.
 */
export function attendancePeopleScope(user: Caller): Prisma.UserWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return {
        OR: [
          { id: user.id },
          { reportsToId: user.id },
          { reportsTo: { reportsToId: user.id } },
        ],
      };
    case 'TL':
      return team(user);
    case 'RECRUITER':
    case 'ACCOUNTS':
      return { id: user.id };
    default:
      return unknownRole(user.role);
  }
}

/** Attendance days follow their person (`attendancePeopleScope`). */
export function attendanceScope(user: Caller): Prisma.AttendanceDayWhereInput {
  return { user: attendancePeopleScope(user) };
}

/** Leave requests follow their person (`attendancePeopleScope`). */
export function leaveScope(user: Caller): Prisma.LeaveRequestWhereInput {
  return { user: attendancePeopleScope(user) };
}

/** Interviews follow their submission. */
export function interviewScope(user: Caller): Prisma.InterviewWhereInput {
  return { submission: submissionScope(user) };
}

/** Interviews as the totals count them (T-2486a, D-22486a). */
export function interviewTotalsScope(user: Caller): Prisma.InterviewWhereInput {
  return { submission: submissionTotalsScope(user) };
}

/** Joinings as the totals count them (T-2486a, D-22486a). */
export function joiningTotalsScope(user: Caller): Prisma.JoiningWhereInput {
  return { submission: submissionTotalsScope(user) };
}

/** Joinings follow their submission. */
export function joiningScope(user: Caller): Prisma.JoiningWhereInput {
  return { submission: submissionScope(user) };
}

/**
 * Joinings a Team Lead reaches as the onboarding owner of the client (T-2157, FLOW-036/037). The
 * onboarding owner gets the joining handoff, and may be a TL under the client's Manager whose team
 * does not own the submission (`mayOwnOnboarding`), so the joinings page reads and writes these as
 * well. It matches `onboardingOwnerOf`: the client's named owner when the TL is it, else the agency's
 * default when the TL is that and the client has no valid named owner. Other roles: none here (the
 * Owner and the client's Manager already reach the client's joinings). Only `JoiningsService` uses
 * it; dashboards and reports keep the team scope.
 */
export function onboardingJoiningScope(user: Caller): Prisma.JoiningWhereInput {
  const client = onboardingClients(user);
  return client ? { submission: { requirement: { client } } } : NOTHING;
}

/** The clients whose onboarding a Team Lead owns; null for every other role and for a Team Lead with no Manager. */
function onboardingClients(user: Caller): Prisma.ClientWhereInput | null {
  return user.role === 'TL' ? onboardingOwnedClients(user) : null;
}

/**
 * Submissions whose joining a caller may work: `submissionWriteScope` plus, for a Team Lead, those of the clients whose
 * onboarding they own, a vendor's candidate hidden from them elsewhere included (D-22486a line 4). It holds adding a
 * joining date; every other write on the submission keeps `submissionWriteScope`.
 */
export function joiningWorkScope(user: Caller): Prisma.SubmissionWhereInput {
  const own = submissionWriteScope(user);
  const client = onboardingClients(user);
  return client ? { OR: [own, { requirement: { client } }] } : own;
}

/**
 * Submissions a caller may move to `to`: `submissionWriteScope` plus, for the Team Lead who owns the client's onboarding,
 * the moves that decide a joining (D-22363, D-22486a line 4): to Joined, and to Dropped once there is a joining (Not joined).
 * A move within one stage is not one of them. Who may confirm it stays `assertOutcomeDecider`, which refuses them a drop
 * after joining: the client's Manager decides that (D-22516a line 6).
 */
export function submissionMoveScope(
  user: Caller,
  to: Stage,
): Prisma.SubmissionWhereInput {
  const own = submissionWriteScope(user);
  const client = onboardingClients(user);
  if (!client || (to !== 'JOINED' && to !== 'DROPPED')) return own;
  return {
    OR: [
      own,
      {
        requirement: { client },
        stage: { not: to },
        ...(to === 'DROPPED' ? { joining: { isNot: null } } : {}),
      },
    ],
  };
}

/**
 * Joined (T-2363, D-22363) and Not joined (`NOT_JOINED_REQUEST`, T-2513, D-22513) requests a Team Lead decides as the
 * client's onboarding owner, as a `where`; null for every other role. The onboarding owner may be a TL whose team does
 * not own the submission (`mayOwnOnboarding`), so the stage-request scopes add these. The Owner and a Manager (who only ever owns their own clients) reach them already.
 */
function joiningRequestsToDecide(
  user: Caller,
): Prisma.StageChangeRequestWhereInput | null {
  const client = onboardingClients(user);
  if (!client) return null;
  return {
    submission: { requirement: { client } },
    OR: [{ toStage: 'JOINED' }, NOT_JOINED_REQUEST],
  };
}

/** Interviews a caller may change: the write scope of their submission (T-865, D-591). */
export function interviewWriteScope(user: Caller): Prisma.InterviewWhereInput {
  return { submission: submissionWriteScope(user) };
}

/** Joinings a caller may change (T-865, D-591). */
export function joiningWriteScope(user: Caller): Prisma.JoiningWhereInput {
  return { submission: submissionWriteScope(user) };
}

/** Stage-change requests a caller may cancel (T-865, D-591). */
export function stageRequestWriteScope(
  user: Caller,
): Prisma.StageChangeRequestWhereInput {
  const own = { submission: submissionWriteScope(user) };
  const toConfirm = joiningRequestsToDecide(user);
  return toConfirm ? { OR: [own, toConfirm] } : own;
}

/** Offer letters follow their submission (T-785, D-120). */
export function offerLetterScope(user: Caller): Prisma.OfferLetterWhereInput {
  return { submission: submissionScope(user) };
}

/** Offer letters a caller may mail (T-1504, D-591): the write scope of their submission. */
export function offerLetterWriteScope(
  user: Caller,
): Prisma.OfferLetterWhereInput {
  return { submission: submissionWriteScope(user) };
}

/**
 * Stage-change requests follow their submission (T-800, D-133), plus, for a Team Lead, the Joined and Not joined requests they
 * decide as the client's onboarding owner (T-2363, D-22363, T-2513), whatever their record scope: even an agency-wide TL
 * does not reach a vendor's row through it (T-2486a, D-22486a). `submissionScope` is never `{}`, so it may sit in `OR`.
 */
export function stageRequestScope(
  user: Caller,
): Prisma.StageChangeRequestWhereInput {
  const own = { submission: submissionScope(user) };
  const toConfirm = joiningRequestsToDecide(user);
  return toConfirm ? { OR: [own, toConfirm] } : own;
}

/** Stage-change log rows as the totals count them (T-2486a, D-22486a). */
export function stageChangeTotalsScope(
  user: Caller,
): Prisma.SubmissionStageChangeWhereInput {
  return { submission: submissionTotalsScope(user) };
}

/** Stage-change log rows follow their submission. */
export function stageChangeScope(
  user: Caller,
): Prisma.SubmissionStageChangeWhereInput {
  return { submission: submissionScope(user) };
}

/**
 * Support requests an agency raised to the platform (T-828, D-700): the Owner sees every request of their agency, a
 * Manager or Accounts person only their own, a TL and a Recruiter none. The platform side is not a scope: it reads
 * across agencies through `PlatformSupportService`, which first checks `isPlatformOperator`.
 */
export function supportRequestScope(
  user: Caller,
): Prisma.SupportRequestWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
    case 'ACCOUNTS':
      return { ...inAgency(user), raisedById: user.id };
    case 'TL':
    case 'RECRUITER':
      return NOTHING;
    default:
      return unknownRole(user.role);
  }
}

/**
 * Client prospects (T-1641, D-1641, T-1693, D-2250): the Owner sees every prospect of the agency; a Manager the
 * ones they or the people below them work (`ownerId`); anyone else only the ones they own (a routed inquiry).
 */
export function clientProspectScope(
  user: Caller,
): Prisma.ClientProspectWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return { ...inAgency(user), owner: managerAndBelow(user) };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return { ...inAgency(user), ownerId: user.id };
    default:
      return unknownRole(user.role);
  }
}

/**
 * Client inquiries (T-1641, D-1641, T-1693, D-2250, FLOW-010): the Owner sees the agency's; a Manager the ones routed
 * to them or the people below them; anyone else only the ones routed to them.
 */
export function clientInquiryScope(
  user: Caller,
): Prisma.ClientInquiryWhereInput {
  switch (user.role) {
    case 'BOSS':
      return inAgency(user);
    case 'MANAGER':
      return { ...inAgency(user), assignee: managerAndBelow(user) };
    case 'TL':
    case 'RECRUITER':
    case 'ACCOUNTS':
      return { ...inAgency(user), assigneeId: user.id };
    default:
      return unknownRole(user.role);
  }
}

/** A Manager and the people below them (two levels down `users.reportsToId`): who routed work may reach. */
function managerAndBelow(user: Caller): Prisma.UserWhereInput {
  return {
    OR: [
      { id: user.id },
      { reportsToId: user.id },
      { reportsTo: { reportsToId: user.id } },
    ],
  };
}
