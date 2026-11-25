import { sentenceDay } from '../common/date-only.js';
import type { MailMessage } from './mail.service.js';

export type JoiningConfirmation = ConfirmationRecipients & {
  candidate: string;
  client: string;
  position: string;
  /** India day `YYYY-MM-DD`; null when the joining row is missing. */
  joiningDate: string | null;
};

/** One line, so a name can never add a header or a blank line. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** An address once, whatever its case: `Deepa@x.in` and `deepa@x.in` are the same mailbox. */
function addOnce(list: string[], email: string | null): void {
  if (!email) return;
  const key = email.toLowerCase();
  if (!list.some((e) => e.toLowerCase() === key)) list.push(email);
}

/** Who a submission confirmation mail goes to (joining T-1639, selected T-2364). */
export type ConfirmationRecipients = {
  recruiterEmail: string;
  vendorEmail: string | null;
  /** The vendor's mapped recruiter (`vendors.recruiterId`, T-2045); null for no vendor, no mapping or an archived one. */
  mappedRecruiterEmail: string | null;
  managerEmail: string | null;
};

/**
 * To = the recruiter, the vendor's mapped recruiter, then the vendor's contact; CC = the manager. Every address
 * appears once, so a mapped recruiter who is also the submission owner gets one copy and a manager already in To is
 * not copied again.
 */
export function confirmationRecipients(c: ConfirmationRecipients): {
  to: string;
  cc: string[];
} {
  const to: string[] = [];
  addOnce(to, c.recruiterEmail);
  addOnce(to, c.mappedRecruiterEmail);
  addOnce(to, c.vendorEmail);
  const cc: string[] = [];
  if (
    c.managerEmail &&
    !to.some((e) => e.toLowerCase() === c.managerEmail?.toLowerCase())
  ) {
    cc.push(c.managerEmail);
  }
  return { to: to.join(', '), cc };
}

/**
 * The mail a confirmed joining sends (T-1639): one message to the recruiter, the vendor's mapped recruiter when the
 * candidate came through a mapped vendor (T-2045) and the vendor's contact email, with the reporting manager in CC.
 * Every address appears once, so a mapped recruiter who is also the submission owner gets one copy.
 */
export function joiningConfirmationMail(c: JoiningConfirmation): MailMessage {
  const candidate = oneLine(c.candidate);
  const client = oneLine(c.client);
  const on = c.joiningDate ? ` on ${sentenceDay(c.joiningDate)}` : '';
  const { to, cc } = confirmationRecipients(c);
  return {
    to,
    cc,
    subject: `Joining confirmed: ${candidate} at ${client}`,
    text: `Hello,\n\n${candidate} has joined ${client} as ${oneLine(c.position)}${on}.\n\nThis is a confirmation of the joining.\n`,
  };
}
