type Mailbox = { email: string; archivedAt: Date | null };

export type MailRecipients = {
  recruiterEmail: string;
  vendorEmail: string | null;
  mappedRecruiterEmail: string | null;
  managerEmail: string | null;
};

/**
 * Who a stage-move confirmation goes to (FLOW-040, T-2045, D-2113), shared by the Selected and Joining mails.
 * CC: the recruiter's reporting manager, else (none or archived) the client's Manager, and nobody when that one is
 * archived too. The vendor's mapped recruiter is the one mapped now, not the one credited at submission; archived is
 * left out.
 */
export function mailRecipients(s: {
  owner: { email: string; reportsTo: Mailbox | null };
  vendor: { contactEmail: string | null; recruiter: Mailbox | null } | null;
  clientManager: Mailbox;
}): MailRecipients {
  const reporting = s.owner.reportsTo;
  const manager =
    reporting && !reporting.archivedAt ? reporting : s.clientManager;
  const mapped = s.vendor?.recruiter ?? null;
  return {
    recruiterEmail: s.owner.email,
    vendorEmail: s.vendor?.contactEmail ?? null,
    mappedRecruiterEmail: mapped && !mapped.archivedAt ? mapped.email : null,
    managerEmail: manager.archivedAt ? null : manager.email,
  };
}
