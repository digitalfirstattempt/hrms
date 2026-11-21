import type { Prisma } from '../generated/prisma/client.js';
import {
  createNotifications,
  type NotificationDb,
} from './create-notifications.js';
import { fromDbDate, sentenceDay } from './date-only.js';

type Person = { id: string; name: string };

/** What a cover moved, as the notice names it: a job, a client or a vendor (T-1901, D-2302). */
export type CoverSubject =
  | { kind: 'REQUIREMENT_COVER'; title: string }
  | { kind: 'CLIENT_COVER'; name: string; clientId: string }
  | { kind: 'VENDOR_COVER'; name: string };

export type CoverNotice = {
  id: string;
  fromUser: Person;
  toUser: Person;
  endsOn: Date;
};

const COVER_KEY_PREFIX = {
  REQUIREMENT_COVER: 'requirement-cover',
  CLIENT_COVER: 'client-cover',
  VENDOR_COVER: 'vendor-cover',
} as const;

function what(subject: CoverSubject): string {
  switch (subject.kind) {
    case 'CLIENT_COVER':
      return `the client ${subject.name}`;
    case 'VENDOR_COVER':
      return `the vendor ${subject.name}`;
    case 'REQUIREMENT_COVER':
      return `the job ${subject.title}`;
  }
}

/**
 * The two notices of a cover moment (T-1901, D-2302): when it starts, the person who covers and the person covered are
 * told who has the work until when; when it ends (on its date or cancelled while running), both are told it is back.
 * Required kinds, keyed `<kind>:<cover id>:<moment>` (unique with the person) so a moment is told once; both rows share
 * the key, so a delivery rule copies the moment once, not once per side (T-2148, D-2148). Written in the caller's
 * transaction.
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
  const documentKey = `${COVER_KEY_PREFIX[subject.kind]}:${cover.id}:${moment}`;
  if (moment === 'started') {
    return [
      {
        ...base,
        userId: cover.toUser.id,
        documentKey,
        message: `You cover ${cover.fromUser.name} on ${thing} until ${until}.`,
      },
      {
        ...base,
        userId: cover.fromUser.id,
        documentKey,
        message: `${cover.toUser.name} covers ${thing} for you until ${until}.`,
      },
    ];
  }
  return [
    {
      ...base,
      userId: cover.fromUser.id,
      documentKey,
      message: `The cover by ${cover.toUser.name} on ${thing} has ended. It is back with you.`,
    },
    {
      ...base,
      userId: cover.toUser.id,
      documentKey,
      message: `Your cover of ${cover.fromUser.name} on ${thing} has ended.`,
    },
  ];
}

/** Writes the notices of one cover moment with the caller's transaction client. */
export function notifyCover(
  tx: NotificationDb,
  cover: CoverNotice,
  subject: CoverSubject,
  moment: 'started' | 'ended',
): Promise<number> {
  return createNotifications(tx, coverNoticeRows(cover, subject, moment), {
    skipDuplicates: true,
  });
}
