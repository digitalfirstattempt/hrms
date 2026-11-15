import { sentenceDay } from '../common/date-only.js';
import type { MailMessage } from '../mail/mail.service.js';

export type ReplacementReminder = {
  candidate: string;
  client: string;
  /** India day `YYYY-MM-DD` the replacement is due. */
  deadlineOn: string;
  recruiterEmail: string;
  vendorEmail: string | null;
  managerEmail: string | null;
};

/** One line, so a name can never add a header or a blank line. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The mail a person sends by hand about an open replacement case (T-1719, FLOW-043): to the recruiter who owns the
 * placement and, when the candidate came through a vendor with a contact email, the vendor, Manager in CC.
 */
export function replacementReminderMail(r: ReplacementReminder): MailMessage {
  const candidate = oneLine(r.candidate);
  const client = oneLine(r.client);
  const to = [r.recruiterEmail];
  if (r.vendorEmail && r.vendorEmail !== r.recruiterEmail) {
    to.push(r.vendorEmail);
  }
  const cc =
    r.managerEmail && !to.includes(r.managerEmail) ? [r.managerEmail] : [];
  const due = sentenceDay(r.deadlineOn);
  return {
    to: to.join(', '),
    cc,
    subject: `Replacement due ${due}: ${candidate} at ${client}`,
    text: `Hello,\n\n${candidate} left ${client}, and a replacement is due by ${due}.\n\nPlease share a replacement candidate before then.\n`,
  };
}
