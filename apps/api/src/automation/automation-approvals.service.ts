import { inAgency } from '../common/agency.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { DecideApprovalDto } from './dto/decide-approval.dto.js';
import type {
  AutomationApprovalPage,
  AutomationApprovalResponse,
} from './dto/automation.response.js';
import type { ListAutomationApprovalsQuery } from './dto/list-automation-approvals.query.js';

type Caller = Pick<SessionUser, 'id' | 'name' | 'role' | 'agencyId'>;

const NOT_FOUND = 'Approval not found.';

const SELECT = {
  id: true,
  title: true,
  approverId: true,
  status: true,
  note: true,
  decidedAt: true,
  createdAt: true,
  rule: { select: { name: true, createdById: true } },
  approver: { select: { name: true } },
} as const;
type Row = Prisma.AutomationApprovalGetPayload<{ select: typeof SELECT }>;

function toResponse(row: Row): AutomationApprovalResponse {
  return {
    id: row.id,
    title: row.title,
    ruleName: row.rule.name,
    approverName: row.approver.name,
    approverId: row.approverId,
    status: row.status,
    note: row.note,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Approvals a rule asked for (T-871, D-321). A person sees the approvals addressed to them; the Owner sees all of them, to read. Only
 * the person it is addressed to decides it (404 for anyone else, so another person's approval does not leak). A decision tells the
 * person whose rule asked, and is not undone.
 */
@Injectable()
export class AutomationApprovalsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListAutomationApprovalsQuery,
  ): Promise<AutomationApprovalPage> {
    const where: Prisma.AutomationApprovalWhereInput = {
      // Owner: every approval of the rules of their agency; anyone else: the ones asked of them.
      ...(isOwner(caller.role)
        ? { rule: { createdBy: inAgency(caller) } }
        : { approverId: caller.id }),
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.automationApproval.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.automationApproval.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async decide(
    caller: Caller,
    id: string,
    dto: DecideApprovalDto,
  ): Promise<AutomationApprovalResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      // Bound to the caller's agency through the rule's creator too (T-822, D-600), besides the approver.
      const scope = { rule: { createdBy: inAgency(caller) } };
      const found = await tx.automationApproval.findFirst({
        where: { id, approverId: caller.id, ...scope },
        select: { id: true },
      });
      if (!found) throw new NotFoundException(NOT_FOUND);
      const { count } = await tx.automationApproval.updateMany({
        where: { id, approverId: caller.id, status: 'PENDING', ...scope },
        data: {
          status: dto.approve ? 'APPROVED' : 'REJECTED',
          note: dto.note ?? null,
          decidedAt: new Date(),
        },
      });
      if (count === 0) {
        throw new ConflictException('Someone already decided this approval.');
      }
      const decided = await tx.automationApproval.findUniqueOrThrow({
        where: { id },
        select: SELECT,
      });
      if (decided.rule.createdById !== caller.id) {
        await createNotifications(tx, [
          {
            userId: decided.rule.createdById,
            kind: 'AUTOMATION_APPROVAL_DECIDED',
            message: `${caller.name} ${dto.approve ? 'approved' : 'rejected'}: ${decided.title}`,
          },
        ]);
      }
      return decided;
    });
    return toResponse(row);
  }
}
