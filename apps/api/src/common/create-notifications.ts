import {
  NOTIFICATION_KIND_LABEL,
  hideMoneyAmounts,
  isRequiredNotificationKind,
  seesNotificationMoney,
  type NotificationKind,
  type Role,
} from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** The delegates `createNotifications` needs; pass the caller's transaction client. */
export type NotificationDb = Pick<
  Prisma.TransactionClient,
  | 'user'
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
  role: Role;
  archivedAt: Date | null;
  mutedNotificationKinds: NotificationKind[];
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

/**
 * The one way to write bell notifications (T-788, D-124). A person's muted kinds (`users.mutedNotificationKinds`)
 * are applied here: a muted kind writes no row for that person. A required kind is never dropped, even if a mute
 * is stored for it. Pass the transaction client from the caller's own `$transaction`, so the notice and the event
 * stay one unit. Returns how many bell rows were written.
 *
 * The agency's delivery rule for the kind (T-2148, D-2148), when it has one, is applied here too: extra recipients
 * get the same notice (amounts hidden from roles outside `NOTIFICATION_MONEY_ROLES`), in-app off writes a hidden row,
 * email on queues one `notification_emails` row per written notice; `NotificationEmailRunner` sends it after commit.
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
  if (rules.length > 0) return withRules(db, open, rules, options);
  const people = await db.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, mutedNotificationKinds: true },
  });
  const muted = new Map(people.map((p) => [p.id, p.mutedNotificationKinds]));
  const wanted = open.filter(
    (row) =>
      isRequiredNotificationKind(row.kind) ||
      !muted.get(row.userId)?.includes(row.kind),
  );
  if (wanted.length === 0) return 0;
  const { count } = await db.notification.createMany({
    data: wanted,
    skipDuplicates: options.skipDuplicates,
  });
  return count;
}

/** The rule path: extra recipients, in-app switch and the email queue (T-2148, D-2148). */
async function withRules(
  db: NotificationDb,
  open: readonly Row[],
  rules: readonly Rule[],
  options: { skipDuplicates?: boolean },
): Promise<number> {
  const ruleOf = new Map(rules.map((r) => [`${r.agencyId}:${r.kind}`, r]));
  const extra = rules.filter(
    (r) => r.recipientRoles.length > 0 || r.recipientUserIds.length > 0,
  );
  const people: Person[] = await db.user.findMany({
    where: {
      OR: [
        { id: { in: [...new Set(open.map((row) => row.userId))] } },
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
      agencyId: true,
      role: true,
      archivedAt: true,
      mutedNotificationKinds: true,
    },
  });
  const personOf = new Map(people.map((p) => [p.id, p]));
  const rule = (row: Row): Rule | undefined => {
    const agencyId = personOf.get(row.userId)?.agencyId;
    return agencyId ? ruleOf.get(`${agencyId}:${row.kind}`) : undefined;
  };

  // One event is the rows that differ only in who they are for; each extra recipient gets one copy of it.
  const events = new Map<string, { row: Row; rule: Rule; told: Set<string> }>();
  for (const row of open) {
    const r = rule(row);
    if (!r) continue;
    const { userId, ...rest } = row;
    const key = `${r.agencyId}:${JSON.stringify(rest)}`;
    const event = events.get(key) ?? { row, rule: r, told: new Set() };
    event.told.add(userId);
    events.set(key, event);
  }
  const copies: Row[] = [];
  for (const { row, rule: r, told } of events.values()) {
    for (const p of people) {
      if (told.has(p.id) || p.agencyId !== r.agencyId || p.archivedAt) {
        continue;
      }
      if (
        !r.recipientRoles.includes(p.role) &&
        !r.recipientUserIds.includes(p.id)
      ) {
        continue;
      }
      told.add(p.id);
      copies.push({
        ...row,
        userId: p.id,
        message: seesNotificationMoney(p.role)
          ? row.message
          : hideMoneyAmounts(row.message),
      });
    }
  }

  const wanted = (list: readonly Row[]): Row[] =>
    list
      .filter(
        (row) =>
          isRequiredNotificationKind(row.kind) ||
          !personOf.get(row.userId)?.mutedNotificationKinds.includes(row.kind),
      )
      .flatMap((row) => {
        const r = rule(row);
        const inApp = !r || r.inApp || isRequiredNotificationKind(row.kind);
        if (inApp) return [row];
        // In-app off: the row is kept hidden only when an email needs it, so a repeat raise is still told once.
        return r.email ? [{ ...row, hidden: true }] : [];
      });

  const select = { id: true, userId: true, kind: true, message: true } as const;
  const written = [
    ...(await insert(db, wanted(open), select, options.skipDuplicates)),
    ...(await insert(db, wanted(copies), select, true)),
  ];
  const emails: Prisma.NotificationEmailCreateManyInput[] = [];
  for (const n of written) {
    const r = ruleOf.get(`${personOf.get(n.userId)?.agencyId}:${n.kind}`);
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

async function insert(
  db: NotificationDb,
  data: Row[],
  select: { id: true; userId: true; kind: true; message: true },
  skipDuplicates: boolean | undefined,
) {
  if (data.length === 0) return [];
  return db.notification.createManyAndReturn({ data, select, skipDuplicates });
}
