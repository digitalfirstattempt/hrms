import type { Prisma } from '../generated/prisma/client.js';
import { createNotifications } from './create-notifications.js';
import { fromDbDate, sentenceDay } from './date-only.js';

type Person = { id: string; name: string };

/** What a cover moved, as the notice names it: a job or a client (T-1901, D-2302). */
export type CoverSubject =
  | { kind: 'REQUIREMENT_COVER'; title: string }
  | { kind: 'CLIENT_COVER'; name: string; clientId: string };

export type CoverNotice = {
  id: string;
  fromUser: Person;
  toUser: Person;
  endsOn: Date;
};

function what(subject: CoverSubject): string {
  return subject.kind === 'CLIENT_COVER'
    ? `the client ${subject.name}`
    : `the job ${subject.title}`;
}

/**
 * The two notices of a cover moment (T-1901, D-2302): when it starts, the person who covers and the person covered are
 * told who has the work until when; when it ends (on its date or cancelled while running), both are told it is back.
 * Required kinds, keyed `<kind>:<cover id>:<moment>` so a moment is told once. Written in the caller's transaction.
 */
export function coverNoticeRows(
  cover: CoverNotice,
  subject: CoverSubject,
  moment: 'started' | 'ended',
): Prisma.NotificationCreateManyInput[] {
  const thing = what(subject);
  const until = sentenceDay(fromDbDate(cover.endsOn));
  const base = {
    kind: subject.kind,
    clientId: subject.kind === 'CLIENT_COVER' ? subject.clientId : null,
  };
  const key = (who: 'from' | 'to') =>
    `${subject.kind === 'CLIENT_COVER' ? 'client-cover' : 'requirement-cover'}:${cover.id}:${moment}:${who}`;
  if (moment === 'started') {
    return [
      {
        ...base,
        userId: cover.toUser.id,
        documentKey: key('to'),
        message: `You cover ${cover.fromUser.name} on ${thing} until ${until}.`,
      },
      {
        ...base,
        userId: cover.fromUser.id,
        documentKey: key('from'),
        message: `${cover.toUser.name} covers ${thing} for you until ${until}.`,
      },
    ];
  }
  return [
    {
      ...base,
      userId: cover.fromUser.id,
      documentKey: key('from'),
      message: `The cover by ${cover.toUser.name} on ${thing} has ended. It is back with you.`,
    },
    {
      ...base,
      userId: cover.toUser.id,
      documentKey: key('to'),
      message: `Your cover of ${cover.fromUser.name} on ${thing} has ended.`,
    },
  ];
}

/** Writes the notices of one cover moment with the caller's transaction client. */
export function notifyCover(
  tx: Pick<
    Prisma.TransactionClient,
    'user' | 'notification' | 'platformNotificationEvent'
  >,
  cover: CoverNotice,
  subject: CoverSubject,
  moment: 'started' | 'ended',
): Promise<number> {
  return createNotifications(tx, coverNoticeRows(cover, subject, moment), {
    skipDuplicates: true,
  });
}
