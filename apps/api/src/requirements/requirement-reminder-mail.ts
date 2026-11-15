import type { MailMessage } from '../mail/mail.service.js';

export type RequirementReminder = {
  code: number;
  title: string;
  client: string;
  openings: number;
  senderName: string;
  /** The other people assigned now, each with an address. */
  assigneeEmails: string[];
  /** The client's Manager; copied when active. */
  managerEmail: string | null;
};

/** One line, so a name can never add a header or a blank line. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The reminder a person assigned to a requirement sends by hand (T-1768, FLOW-052, D-1768): to the other people
 * assigned to it now, the client's Manager in CC. Returns null when nobody else is assigned.
 */
export function requirementReminderMail(
  r: RequirementReminder,
): MailMessage | null {
  const to = [...new Set(r.assigneeEmails)];
  if (to.length === 0) return null;
  const cc =
    r.managerEmail && !to.includes(r.managerEmail) ? [r.managerEmail] : [];
  const code = `REQ-${String(r.code).padStart(4, '0')}`;
  const title = oneLine(r.title);
  const client = oneLine(r.client);
  const sender = oneLine(r.senderName);
  return {
    to: to.join(', '),
    cc,
    subject: `Reminder: ${title} at ${client} (${code})`,
    text: `Hello,\n\nThis is a reminder from ${sender} about ${title} at ${client} (${code}), ${r.openings} ${r.openings === 1 ? 'opening' : 'openings'}.\n\nPlease share candidates for it and update the pipeline.\n`,
  };
}
