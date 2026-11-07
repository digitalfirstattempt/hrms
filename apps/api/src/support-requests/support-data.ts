import { NotFoundException } from '@nestjs/common';
import type { SupportRequestStatus } from '@fa/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type {
  SupportRequestResponse,
  SupportStepResponse,
} from './dto/support-request.response.js';

export const SUPPORT_NOT_FOUND = 'This support request was not found.';

const PERSON = { select: { id: true, name: true } } as const;

/** Everything a response is made of (T-828). The agency view drops the platform names in `supportResponse`. */
export const SUPPORT_SELECT = {
  id: true,
  code: true,
  category: true,
  status: true,
  subject: true,
  description: true,
  createdAt: true,
  resolutionNote: true,
  resolvedAt: true,
  agency: { select: { id: true, code: true, name: true } },
  raisedBy: PERSON,
  assignedTo: PERSON,
  evidence: {
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      byAgency: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  changes: {
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      fromAssigneeId: true,
      toAssigneeId: true,
      note: true,
      byAgency: true,
      createdAt: true,
      changedBy: PERSON,
      toAssignee: PERSON,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.SupportRequestSelect;

export type SupportRow = Prisma.SupportRequestGetPayload<{
  select: typeof SUPPORT_SELECT;
}>;

export type SupportView = 'agency' | 'platform';

function stepResponse(
  step: SupportRow['changes'][number],
  view: SupportView,
): SupportStepResponse {
  const platform = view === 'platform';
  const showBy = platform || step.byAgency;
  return {
    id: step.id,
    fromStatus: step.fromStatus,
    toStatus: step.toStatus,
    note: step.note,
    at: step.createdAt.toISOString(),
    byAgency: step.byAgency,
    by: showBy ? step.changedBy : null,
    assignmentChanged: step.fromAssigneeId !== step.toAssigneeId,
    assignedTo: platform ? step.toAssignee : null,
  };
}

/** `canAct` is decided by the caller's service; the agency never learns which platform person has the request. */
export function supportResponse(
  row: SupportRow,
  view: SupportView,
  canAct: boolean,
): SupportRequestResponse {
  return {
    id: row.id,
    code: row.code,
    category: row.category,
    status: row.status,
    subject: row.subject,
    description: row.description,
    agency: row.agency,
    raisedBy: row.raisedBy,
    assigned: row.assignedTo !== null,
    assignedTo: view === 'platform' ? row.assignedTo : null,
    createdAt: row.createdAt.toISOString(),
    resolutionNote: row.resolutionNote,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    steps: row.changes.map((step) => stepResponse(step, view)),
    evidence: row.evidence.map((item) => ({
      id: item.id,
      fileName: item.fileName,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      uploadedAt: item.createdAt.toISOString(),
      byAgency: item.byAgency,
    })),
    canAct,
  };
}

/** The request's state under a row lock, so two steps at once cannot both pass the status check. */
export async function lockSupportRequest(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<{ status: SupportRequestStatus; assignedToId: string | null }> {
  const [row] = await tx.$queryRaw<
    { status: SupportRequestStatus; assignedToId: string | null }[]
  >`SELECT "status", "assignedToId" FROM "support_requests" WHERE "id" = ${id} FOR UPDATE`;
  if (!row) throw new NotFoundException(SUPPORT_NOT_FOUND);
  return row;
}
