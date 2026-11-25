import {
  confirmationRecipients,
  oneLine,
  type ConfirmationRecipients,
} from './joining-confirmation-mail.js';
import type { MailMessage } from './mail.service.js';

export type SelectedNotice = ConfirmationRecipients & {
  candidate: string;
  client: string;
  position: string;
};

/**
 * The mail a move to Selected sends (T-2364, D-22364): the same recipients as the joining confirmation (T-1639) —
 * the recruiter, the vendor's mapped recruiter and the vendor's contact in To, the manager in CC, each address once.
 */
export function selectedMail(c: SelectedNotice): MailMessage {
  const candidate = oneLine(c.candidate);
  const client = oneLine(c.client);
  const { to, cc } = confirmationRecipients(c);
  return {
    to,
    cc,
    subject: `Selected: ${candidate} at ${client}`,
    text: `Hello,\n\n${candidate} has been selected by ${client} for ${oneLine(c.position)}.\n\nThe next step is the offer and the joining.\n`,
  };
}
