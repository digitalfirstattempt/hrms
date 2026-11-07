import type { SubscriptionNoticeKind } from '../generated/prisma/client.js';
import type { MailMessage } from '../mail/mail.service.js';
import { indiaDay, sentenceDay } from '../common/date-only.js';

/**
 * The expiry mails (T-826, F-093, D-750). Plain text, to the agency's Owner, naming the agency and the dates only.
 * `ending` says whether it is a trial or a plan that was set to end.
 */
export function subscriptionNoticeMail(input: {
  kind: SubscriptionNoticeKind;
  to: string;
  ownerName: string;
  agencyName: string;
  periodEnd: Date;
  trial: boolean;
  link: string;
  /** The platform's grace length (T-1591), named in the LAPSED mail. */
  graceDays: number;
}): MailMessage {
  const what = input.trial ? 'trial' : 'plan';
  const day = sentenceDay(indiaDay(input.periodEnd));
  const head = `Hello ${input.ownerName},`;
  const tail = [
    '',
    `Open the Subscription page to choose a plan: ${input.link}`,
  ];
  if (input.kind === 'LAPSED') {
    return {
      to: input.to,
      subject: `The ${what} of ${input.agencyName} has ended`,
      text: [
        head,
        '',
        `The ${what} of ${input.agencyName} ended on ${day}.`,
        input.graceDays > 0
          ? `Everything keeps working for ${input.graceDays} ${input.graceDays === 1 ? 'day' : 'days'}. After that the workspace becomes read only, and later it is suspended.`
          : 'The workspace is now read only, and later it is suspended.',
        ...tail,
      ].join('\n'),
    };
  }
  const left = input.kind === 'EXPIRING_1' ? 'tomorrow' : 'in a week';
  return {
    to: input.to,
    subject: `The ${what} of ${input.agencyName} ends ${left}`,
    text: [
      head,
      '',
      `The ${what} of ${input.agencyName} ends on ${day}.`,
      'Choose a plan before then so the workspace stays fully available.',
      ...tail,
    ].join('\n'),
  };
}
