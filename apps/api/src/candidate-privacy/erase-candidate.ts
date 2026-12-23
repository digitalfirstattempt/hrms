import { ERASED_CANDIDATE_NAME } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';

/** Job forms read and blanked per round, so a person with any number of forms never needs an unbounded read. */
export const ERASE_FORMS_PAGE_SIZE = 500;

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
  // Calls logged on this person's partner applications (T-2474, D-22474) may hold what they said.
  await tx.submissionCallChange.updateMany({
    where: { submission: { candidateId }, note: { not: null } },
    data: { note: null },
  });
  // Public job forms converted into this person, or moved onto them by a merge, carry what the applicant typed
  // (T-2096, D-2242). Their resume moved to the candidate on conversion, so none is left here. The row stays for
  // the job's counts and the conversion record.
  let after: string | undefined;
  for (;;) {
    const applications = await tx.jobApplication.findMany({
      where: { candidateId, ...(after ? { id: { gt: after } } : {}) },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: ERASE_FORMS_PAGE_SIZE,
    });
    if (applications.length === 0) break;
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
        location: null,
        qualification: null,
        industry: null,
        currentCompany: null,
        currentCtcPaise: null,
        customFields: Prisma.DbNull,
        remark: null,
      },
    });
    await tx.jobApplicationRemarkChange.updateMany({
      where: { applicationId: { in: ids } },
      data: { fromRemark: null, toRemark: null },
    });
    await tx.jobApplicationCallChange.updateMany({
      where: { applicationId: { in: ids } },
      data: { note: null },
    });
    if (applications.length < ERASE_FORMS_PAGE_SIZE) break;
    after = ids[ids.length - 1];
  }
  // A merge keeps for an undo the custom values it adopted (T-845) and the survivor's vendor columns from before
  // (T-996, D-412): they are the person's data too. Without them an undo of this merge is refused.
  await tx.$executeRaw`UPDATE "candidate_merges" SET "moved" = ("moved" - 'customFields') #- '{undo,survivorBefore}' WHERE "survivorId" = ${candidateId} OR "loserId" = ${candidateId}`;
  return before.resumeKey;
}

/**
 * Where a person's public job forms are, in their agency (T-2114, D-2311): the forms converted into them or moved
 * onto them by a merge, and the forms nobody converted that share their phone or email. A form converted into
 * someone else is that person's.
 */
export function applicationsOfPerson(person: {
  id: string;
  phone: string;
  email: string | null;
  agencyId: string;
}): Prisma.JobApplicationWhereInput {
  return {
    requirement: { client: { agencyId: person.agencyId } },
    OR: [{ candidateId: person.id }, unconvertedMatch(person)],
  };
}

function unconvertedMatch(person: {
  phone: string;
  email: string | null;
}): Prisma.JobApplicationWhereInput {
  return {
    candidateId: null,
    OR: [
      { phone: person.phone },
      ...(person.email
        ? [{ email: { equals: person.email, mode: 'insensitive' as const } }]
        : []),
    ],
  };
}

/**
 * An erasure request also blanks the public job forms nobody converted that share the person's phone or email in
 * their agency (T-2114, D-2311), with the blanking `eraseCandidate` gives converted forms, and drops their resume.
 * Call it before `eraseCandidate`, while the phone and email are still there. Returns the resume keys to delete after
 * commit. The undo of an import does not call it: that erases records the import made, not a person who asked.
 */
export async function eraseMatchingApplications(
  tx: Prisma.TransactionClient,
  candidateId: string,
): Promise<string[]> {
  const person = await tx.candidate.findUniqueOrThrow({
    where: { id: candidateId },
    select: { phone: true, email: true, agencyId: true },
  });
  const keys: string[] = [];
  let after: string | undefined;
  for (;;) {
    const applications = await tx.jobApplication.findMany({
      where: {
        requirement: { client: { agencyId: person.agencyId } },
        ...unconvertedMatch(person),
        ...(after ? { id: { gt: after } } : {}),
      },
      select: { id: true, resumeKey: true },
      orderBy: { id: 'asc' },
      take: ERASE_FORMS_PAGE_SIZE,
    });
    if (applications.length === 0) break;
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
        location: null,
        qualification: null,
        industry: null,
        currentCompany: null,
        currentCtcPaise: null,
        customFields: Prisma.DbNull,
        remark: null,
        resumeKey: null,
        resumeFileName: null,
        resumeMimeType: null,
        resumeSizeBytes: null,
      },
    });
    await tx.jobApplicationRemarkChange.updateMany({
      where: { applicationId: { in: ids } },
      data: { fromRemark: null, toRemark: null },
    });
    await tx.jobApplicationCallChange.updateMany({
      where: { applicationId: { in: ids } },
      data: { note: null },
    });
    for (const a of applications) if (a.resumeKey) keys.push(a.resumeKey);
    if (applications.length < ERASE_FORMS_PAGE_SIZE) break;
    after = ids[ids.length - 1];
  }
  return keys;
}
