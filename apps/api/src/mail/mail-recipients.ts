import { clientDisplayName } from '@fa/shared';
import { clientNameOf } from '../common/client-name.js';
import { hiddenFromLead } from '../common/vendor-row-lead.js';

type Mailbox = { email: string; archivedAt: Date | null };

/** The recruiter's reporting manager as a confirmation mail reads them. */
type Reporting = Mailbox & { id: string; role: string };

export type MailRecipients = {
  recruiterEmail: string;
  vendorEmail: string | null;
  mappedRecruiterEmail: string | null;
  managerEmail: string | null;
};

/**
 * The client's name a confirmation or replacement reminder prints (T-2507): a mail the vendor also gets follows the portal's rule
 * (`clientNameOf`), so a client the job hides reads "Confidential Client"; a staff-only mail names the client.
 */
export function mailClientName(
  requirement: { showClientName: boolean; client: { name: string } },
  recipients: Pick<MailRecipients, 'vendorEmail'>,
): string {
  return recipients.vendorEmail
    ? clientDisplayName(clientNameOf(requirement))
    : requirement.client.name;
}

/**
 * Who a stage-move confirmation goes to (FLOW-040, T-2045, D-2113), shared by the Selected and Joining mails.
 * CC: the recruiter's reporting manager, else (none, archived, or a Team Lead the vendor's candidate is hidden from,
 * T-2486a, D-22486a) the client's Manager, and nobody when that one is
 * archived too. The vendor's mapped recruiter is the one mapped now, not the one credited at submission; archived is
 * left out.
 */
export function mailRecipients(s: {
  owner: { email: string; reportsTo: Reporting | null };
  vendorId: string | null;
  jobTeam: readonly { userId: string }[];
  vendor: { contactEmail: string | null; recruiter: Mailbox | null } | null;
  clientManager: Mailbox;
}): MailRecipients {
  const reporting = s.owner.reportsTo;
  const manager =
    reporting && !reporting.archivedAt && !hiddenFromLead(reporting, s)
      ? reporting
      : s.clientManager;
  const mapped = s.vendor?.recruiter ?? null;
  return {
    recruiterEmail: s.owner.email,
    vendorEmail: s.vendor?.contactEmail ?? null,
    mappedRecruiterEmail: mapped && !mapped.archivedAt ? mapped.email : null,
    managerEmail: manager.archivedAt ? null : manager.email,
  };
}
