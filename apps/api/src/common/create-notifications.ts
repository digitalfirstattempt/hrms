import {
  NOTIFICATION_KIND_LABEL,
  hideMoneyAmounts,
  isManager,
  isPopupNotificationKind,
  isRequiredNotificationKind,
  mayReceiveNotificationCopyOf,
  ownerSeesNotificationKind,
  seesCopiedNotificationMoney,
  type NotificationKind,
  type Role,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import { currentActorId } from './request-actor.js';

/** The delegates `createNotifications` needs; pass the caller's transaction client. */
export type NotificationDb = Pick<
  Prisma.TransactionClient,
  | 'user'
  | 'client'
  | 'invoice'
  | 'notification'
  | 'platformNotificationEvent'
  | 'notificationEventSetting'
  | 'notificationEmail'
>;

type Row = Prisma.NotificationCreateManyInput;

const RULE_SELECT = {
  agencyId: true,
  kind: true,
  inApp: true,
  email: true,
  recipientRoles: true,
  recipientUserIds: true,
  ccEmails: true,
} satisfies Prisma.NotificationEventSettingSelect;

type Rule = Prisma.NotificationEventSettingGetPayload<{
  select: typeof RULE_SELECT;
}>;

type Person = {
  id: string;
  agencyId: string;
  name: string;
  role: Role;
  archivedAt: Date | null;
};

/** The subject of a notification email; a reminder says so (T-2148). */
export function notificationEmailSubject(
  kind: NotificationKind,
  reminder: boolean,
): string {
  const label = NOTIFICATION_KIND_LABEL[kind];
  return reminder ? `Reminder: ${label}` : label;
}

/** The body of a notification email before the runner adds the link: a CC'd mail never shows amounts (D-2148). */
export function notificationEmailText(message: string, cc: string[]): string {
  return cc.length > 0 ? hideMoneyAmounts(message) : message;
}

/** A copied notice names whom it was written to, since its sentence speaks to that person (T-2148, D-2148). */
export function copyMessage(toName: string, message: string): string {
  return `Copy of a notice to ${toName}: ${message}`;
}

/** What makes rows one event: every field but the person and the sentence, in a fixed order. */
function eventKey(row: Row): string {
  return JSON.stringify(
    Object.entries(row)
      .filter(([field]) => field !== 'userId' && field !== 'message')
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

/**
 * The one way to write bell notifications (T-788, D-124). A person cannot mute a kind (T-2335, D-22335): only the
 * Owner's per-kind settings switch alerts on or off, so every row reaches its person. Pass the transaction client from the caller's own `$transaction`, so the notice and the event
 * stay one unit. Returns how many bell rows were written.
 *
 * The agency's delivery rule for the kind (T-2148, D-2148), when it has one, is applied here too: extra recipients
 * get one copy per event, never one already told in the call (amounts hidden from roles outside
 * `NOTIFICATION_MONEY_ROLES`, finance and pay kinds copied only to those roles; a Manager also reads, and gets the
 * client finance kinds of, notices about a client they manage, T-2168a), in-app off writes a hidden row,
 * email on queues one `notification_emails` row per written notice; `NotificationEmailRunner` sends it after commit.
 * A popup kind with no rule gets `defaultRule`: emailed to the person, no CC (T-2343, D-22343).
 */
export async function createNotifications(
  db: NotificationDb,
  rows: readonly Row[],
  options: { skipDuplicates?: boolean } = {},
): Promise<number> {
  if (rows.length === 0) return 0;
  // A kind the platform switched off (T-1633, D-1180) is dropped for everyone; required kinds can never be off.
  const off = new Set(
    (
      await db.platformNotificationEvent.findMany({
        where: { enabled: false },
        select: { kind: true },
      })
    ).map((e) => e.kind),
  );
  const open = rows.filter((row) => !off.has(row.kind));
  if (open.length === 0) return 0;
  const userIds = [...new Set(open.map((row) => row.userId))];
  const rules = await db.notificationEventSetting.findMany({
    where: {
      kind: { in: [...new Set(open.map((row) => row.kind))] },
      agency: { users: { some: { id: { in: userIds } } } },
    },
    select: RULE_SELECT,
  });
  // A popup kind with no rule is still emailed (T-2343, D-22343), and every kind the Owner sees is copied to the
  // Owner (T-2450, D-22450), so both take the rule path with the default rule.
  if (
    rules.length > 0 ||
    open.some(
      (row) =>
        isPopupNotificationKind(row.kind) ||
        ownerSeesNotificationKind(row.kind),
    )
  )
    return withRules(db, open, rules, options);
  const { count } = await db.notification.createMany({
    data: open,
    skipDuplicates: options.skipDuplicates,
  });
  return count;
}

/**
 * The rule an agency without a stored row gets (T-2343, D-22343; T-2450, D-22450): in-app on, no CC, and each active
 * Owner as a recipient of every kind the Owner sees. A popup kind is also emailed to the person. A kind that is
 * neither has no rule (in-app only, no copy).
 */
export function defaultRule(
  agencyId: string,
  kind: NotificationKind,
): Rule | undefined {
  const popup = isPopupNotificationKind(kind);
  const owner = ownerSeesNotificationKind(kind);
  if (!popup && !owner) return undefined;
  return {
    agencyId,
    kind,
    inApp: true,
    email: popup,
    recipientRoles: owner ? ['BOSS'] : [],
    recipientUserIds: [],
    ccEmails: [],
  };
}

/** A stored rule still copies the Owner on a kind the Owner sees; the Owner switches a kind off with in-app off. */
function withOwner(rule: Rule): Rule {
  if (
    !ownerSeesNotificationKind(rule.kind) ||
    rule.recipientRoles.includes('BOSS')
  )
    return rule;
  return { ...rule, recipientRoles: [...rule.recipientRoles, 'BOSS'] };
}

/** The rule path: extra recipients, in-app switch and the email queue (T-2148, D-2148). */
async function withRules(
  db: NotificationDb,
  open: readonly Row[],
  rules: readonly Rule[],
  options: { skipDuplicates?: boolean },
): Promise<number> {
  const ruleOf = new Map(
    rules.map((r) => [`${r.agencyId}:${r.kind}`, withOwner(r)]),
  );
  const extra = rules.filter(
    (r) => r.recipientRoles.length > 0 || r.recipientUserIds.length > 0,
  );
  const rowUserIds = [...new Set(open.map((row) => row.userId))];
  const people: Person[] = await db.user.findMany({
    where: {
      OR: [
        { id: { in: rowUserIds } },
        // The Owners of every agency a row is for, who may get the Owner's copy (T-2450, D-22450).
        {
          role: 'BOSS',
          archivedAt: null,
          agency: { users: { some: { id: { in: rowUserIds } } } },
        },
        ...extra.map((r) => ({
          agencyId: r.agencyId,
          archivedAt: null,
          OR: [
            { role: { in: r.recipientRoles } },
            { id: { in: r.recipientUserIds } },
          ],
        })),
      ],
    },
    select: {
      id: true,
      name: true,
      agencyId: true,
      role: true,
      archivedAt: true,
    },
  });
  const personOf = new Map(people.map((p) => [p.id, p]));
  const ruleAt = (agencyId: string | undefined, kind: NotificationKind) =>
    agencyId
      ? (ruleOf.get(`${agencyId}:${kind}`) ?? defaultRule(agencyId, kind))
      : undefined;
  const rule = (row: Row): Rule | undefined =>
    ruleAt(personOf.get(row.userId)?.agencyId, row.kind);

  // Everyone this call already tells, per agency and kind: an extra recipient is never one of them (D-2148).
  const told = new Map<string, Set<string>>();
  // One event is the rows that differ only in who they are for and how the sentence speaks to them (a cover tells both
  // people in their own words); each extra recipient gets one copy of it, whichever of its rows comes first.
  const events = new Map<string, { row: Row; rule: Rule }>();
  for (const row of open) {
    const r = rule(row);
    if (!r) continue;
    const at = `${r.agencyId}:${row.kind}`;
    told.set(at, (told.get(at) ?? new Set()).add(row.userId));
    const key = `${r.agencyId}:${eventKey(row)}`;
    if (!events.has(key)) events.set(key, { row, rule: r });
  }
  const managerOf = await clientManagers(
    db,
    [...events.values()],
    people.some((p) => isManager(p.role) && !p.archivedAt),
  );
  const copies: Row[] = [];
  // The person whose request this is never gets a copy of their own action (T-2450, D-22450).
  const actorId = currentActorId();
  for (const { row, rule: r } of events.values()) {
    const original = told.get(`${r.agencyId}:${row.kind}`);
    const to = personOf.get(row.userId)?.name ?? 'someone';
    for (const p of people) {
      if (
        original?.has(p.id) ||
        p.id === actorId ||
        p.agencyId !== r.agencyId ||
        p.archivedAt
      ) {
        continue;
      }
      if (
        !r.recipientRoles.includes(p.role) &&
        !r.recipientUserIds.includes(p.id)
      ) {
        continue;
      }
      // A Manager reads money in a copy only about a client they manage (T-2168a, D-22168a).
      const managesClient = managerOf(row, r.agencyId) === p.id;
      // A finance or pay notice reaches only the people who read that money, whatever the rule says (NEW-012).
      if (!mayReceiveNotificationCopyOf(row.kind, p.role, managesClient)) {
        continue;
      }
      const message = seesCopiedNotificationMoney(p.role, managesClient)
        ? row.message
        : hideMoneyAmounts(row.message);
      copies.push({
        ...row,
        userId: p.id,
        message: copyMessage(to, message),
      });
    }
  }

  const wanted = (list: readonly Row[]): Row[] =>
    list.flatMap((row) => {
      const r = rule(row);
      const inApp = !r || r.inApp || isRequiredNotificationKind(row.kind);
      if (inApp) return [row];
      // In-app off: the row is kept hidden only when an email needs it, so a repeat raise is still told once.
      return r.email ? [{ ...row, hidden: true }] : [];
    });

  // No stored rule and no emailed kind in the call: nothing to queue, so the rows are written as before, with the
  // Owner's copies (T-2450, D-22450) next to them.
  if (
    rules.length === 0 &&
    !open.some((row) => isPopupNotificationKind(row.kind))
  ) {
    const { count } = await db.notification.createMany({
      data: wanted(open),
      skipDuplicates: options.skipDuplicates,
    });
    if (copies.length === 0) return count;
    const added = await db.notification.createMany({
      data: wanted(copies),
      skipDuplicates: true,
    });
    return count + added.count;
  }

  const select = { id: true, userId: true, kind: true, message: true } as const;
  const written = [
    ...(await insert(db, wanted(open), select, options.skipDuplicates)),
    ...(await insert(db, wanted(copies), select, true)),
  ];
  const emails: Prisma.NotificationEmailCreateManyInput[] = [];
  for (const n of written) {
    const r = ruleAt(personOf.get(n.userId)?.agencyId, n.kind);
    if (!r?.email) continue;
    emails.push({
      agencyId: r.agencyId,
      userId: n.userId,
      kind: n.kind,
      subject: notificationEmailSubject(n.kind, false),
      text: notificationEmailText(n.message, r.ccEmails),
      cc: r.ccEmails,
    });
  }
  if (emails.length > 0)
    await db.notificationEmail.createMany({ data: emails });
  return written.length;
}

/**
 * The manager of the client each event names (`clientId`, else the client of `invoiceId`), bound to the rule's
 * agency (T-2168a, D-22168a). Read only when a Manager may get a copy, so most calls add no query.
 */
async function clientManagers(
  db: NotificationDb,
  events: readonly { row: Row; rule: Rule }[],
  anyManager: boolean,
): Promise<(row: Row, agencyId: string) => string | null> {
  const none = () => null;
  if (!anyManager) return none;
  const agencyIds = [...new Set(events.map((e) => e.rule.agencyId))];
  const clientIds = [
    ...new Set(events.flatMap((e) => (e.row.clientId ? [e.row.clientId] : []))),
  ];
  const invoiceIds = [
    ...new Set(
      events.flatMap((e) => (e.row.invoiceId ? [e.row.invoiceId] : [])),
    ),
  ];
  if (clientIds.length === 0 && invoiceIds.length === 0) return none;
  const select = { id: true, agencyId: true, managerId: true } as const;
  // One after the other: `db` is usually the caller's interactive transaction.
  const clients =
    clientIds.length === 0
      ? []
      : await db.client.findMany({
          where: { id: { in: clientIds }, agencyId: { in: agencyIds } },
          select,
        });
  const invoices =
    invoiceIds.length === 0
      ? []
      : await db.invoice.findMany({
          where: {
            id: { in: invoiceIds },
            client: { agencyId: { in: agencyIds } },
          },
          select: { id: true, client: { select } },
        });
  const byClient = new Map(clients.map((c) => [c.id, c]));
  const byInvoice = new Map(invoices.map((i) => [i.id, i.client]));
  return (row, agencyId) => {
    const client = row.clientId
      ? byClient.get(row.clientId)
      : row.invoiceId
        ? byInvoice.get(row.invoiceId)
        : undefined;
    return client?.agencyId === agencyId ? client.managerId : null;
  };
}

async function insert(
  db: NotificationDb,
  data: Row[],
  select: { id: true; userId: true; kind: true; message: true },
  skipDuplicates: boolean | undefined,
) {
  if (data.length === 0) return [];
  return db.notification.createManyAndReturn({ data, select, skipDuplicates });
}
