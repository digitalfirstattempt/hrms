import { ERASED_CANDIDATE_NAME } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Erases one candidate's personal data in the caller's transaction (T-845, D-322): the identity and profile columns are
 * blanked (the phone becomes a placeholder, since it is unique and not null), the record is archived, and the free text
 * on its notes, contacts, consent events, merges and converted job applications is removed. Returns the resume's storage key for the caller to delete
 * after commit. Shared by an erasure request and by the undo of a candidate import (T-1031, D-501).
 */
export async function eraseCandidate(
  tx: Prisma.TransactionClient,
  candidateId: string,
  byId: string,
): Promise<string | null> {
  const before = await tx.candidate.findUniqueOrThrow({
    where: { id: candidateId },
    select: { resumeKey: true, archivedAt: true, erasedAt: true },
  });
  const now = new Date();
  await tx.candidate.update({
    where: { id: candidateId },
    data: {
      name: ERASED_CANDIDATE_NAME,
      // phone is unique and not null: a placeholder no mobile number can match (CHECK candidates_phone_mobile).
      phone: `erased-${candidateId}`,
      email: null,
      currentCompany: null,
      experienceMonths: null,
      currentCtcPaise: null,
      expectedCtcPaise: null,
      noticePeriodDays: null,
      currentLocation: null,
      education: null,
      skills: null,
      dateOfBirth: null,
      gender: null,
      sector: null,
      cvSharedWith: null,
      ownsTwoWheeler: null,
      notes: null,
      customFields: {},
      resumeKey: null,
      resumeFileName: null,
      resumeMimeType: null,
      resumeSizeBytes: null,
      resumeUploadedAt: null,
      vendorRemark: null,
      erasedAt: before.erasedAt ?? now,
      archivedAt: before.archivedAt ?? now,
    },
  });
  await tx.candidateNote.updateMany({
    where: { candidateId },
    data: { body: '[erased]', archivedAt: now, archivedById: byId },
  });
  await tx.candidateContact.updateMany({
    where: { candidateId, note: { not: null } },
    data: { note: null },
  });
  await tx.candidateConsentEvent.updateMany({
    where: { candidateId, note: { not: null } },
    data: { note: null },
  });
  // Public job forms converted into this person, or moved onto them by a merge, carry what the applicant typed
  // (T-2096, D-2242). Their resume moved to the candidate on conversion, so none is left here. The row stays for
  // the job's counts and the conversion record.
  const applications = await tx.jobApplication.findMany({
    where: { candidateId },
    select: { id: true },
  });
  if (applications.length > 0) {
    const ids = applications.map((a) => a.id);
    await tx.jobApplication.updateMany({
      where: { id: { in: ids } },
      data: {
        name: ERASED_CANDIDATE_NAME,
        phone: `erased-${candidateId}`,
        email: null,
        skills: null,
        note: null,
        experienceYears: null,
        remark: null,
      },
    });
    await tx.jobApplicationRemarkChange.updateMany({
      where: { applicationId: { in: ids } },
      data: { fromRemark: null, toRemark: null },
    });
  }
  // A merge keeps for an undo the custom values it adopted (T-845) and the survivor's vendor columns from before
  // (T-996, D-412): they are the person's data too. Without them an undo of this merge is refused.
  await tx.$executeRaw`UPDATE "candidate_merges" SET "moved" = ("moved" - 'customFields') #- '{undo,survivorBefore}' WHERE "survivorId" = ${candidateId} OR "loserId" = ${candidateId}`;
  return before.resumeKey;
}
