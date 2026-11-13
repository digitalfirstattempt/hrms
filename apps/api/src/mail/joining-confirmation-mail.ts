import { sentenceDay } from '../common/date-only.js';
import type { MailMessage } from './mail.service.js';

export type JoiningConfirmation = {
  candidate: string;
  client: string;
  position: string;
  /** India day `YYYY-MM-DD`; null when the joining row is missing. */
  joiningDate: string | null;
  recruiterEmail: string;
  vendorEmail: string | null;
  managerEmail: string | null;
};

/** One line, so a name can never add a header or a blank line. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The mail a confirmed joining sends (T-1639): one message to the recruiter and, when the candidate came
 * through a vendor with a contact email, the vendor, with the client's Manager in CC.
 */
export function joiningConfirmationMail(c: JoiningConfirmation): MailMessage {
  const candidate = oneLine(c.candidate);
  const client = oneLine(c.client);
  const on = c.joiningDate ? ` on ${sentenceDay(c.joiningDate)}` : '';
  const to = [c.recruiterEmail];
  if (c.vendorEmail && c.vendorEmail !== c.recruiterEmail) {
    to.push(c.vendorEmail);
  }
  const cc =
    c.managerEmail && !to.includes(c.managerEmail) ? [c.managerEmail] : [];
  return {
    to: to.join(', '),
    cc,
    subject: `Joining confirmed: ${candidate} at ${client}`,
    text: `Hello,\n\n${candidate} has joined ${client} as ${oneLine(c.position)}${on}.\n\nThis is a confirmation of the joining.\n`,
  };
}
