import { Injectable } from '@nestjs/common';
import { JOINING_DOCUMENT_TYPES, type JoiningDocumentType } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  JoiningDocumentResponse,
  JoiningDocumentsResponse,
} from './dto/joining-document.response.js';
import type { SetJoiningDocumentDto } from './dto/set-joining-document.dto.js';
import { JoiningsService } from './joinings.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId' | 'reportsToId'>;

const DOCUMENT_SELECT = {
  documentType: true,
  status: true,
  tickedAt: true,
  tickedBy: { select: { id: true, name: true } },
} as const;

/**
 * The joining kit (T-768, D-121): one fixed list of documents for every joining, ticked as received
 * or waived. A row exists only for a document somebody has touched; no row is pending. Reads and
 * writes go through the joining's own scope, so a joining outside it is a 404.
 */
@Injectable()
export class JoiningDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly joinings: JoiningsService,
  ) {}

  async list(
    caller: Caller,
    joiningId: string,
  ): Promise<JoiningDocumentsResponse> {
    await this.joinings.assertVisible(caller, joiningId);
    const rows = await this.prisma.joiningDocument.findMany({
      where: { joiningId },
      select: DOCUMENT_SELECT,
    });
    const items = JOINING_DOCUMENT_TYPES.map((type) =>
      toItem(
        type,
        rows.find((row) => row.documentType === type),
      ),
    );
    return {
      items,
      pendingCount: items.filter((item) => item.status === 'PENDING').length,
    };
  }

  /** Sets one document's state and who set it. Anyone allowed to write may change it again. */
  async set(
    caller: Caller,
    joiningId: string,
    type: JoiningDocumentType,
    dto: SetJoiningDocumentDto,
  ): Promise<JoiningDocumentResponse> {
    await this.joinings.assertVisible(caller, joiningId, true);
    const data = {
      status: dto.status,
      tickedById: caller.id,
      tickedAt: new Date(),
    };
    const row = await this.prisma.joiningDocument.upsert({
      where: { joiningId_documentType: { joiningId, documentType: type } },
      create: { joiningId, documentType: type, ...data },
      update: data,
      select: DOCUMENT_SELECT,
    });
    return toItem(type, row);
  }
}

function toItem(
  type: JoiningDocumentType,
  row?: {
    status: JoiningDocumentResponse['status'];
    tickedAt: Date;
    tickedBy: { id: string; name: string };
  },
): JoiningDocumentResponse {
  if (!row) {
    return {
      documentType: type,
      status: 'PENDING',
      tickedBy: null,
      tickedAt: null,
    };
  }
  return {
    documentType: type,
    status: row.status,
    tickedBy: row.tickedBy,
    tickedAt: row.tickedAt.toISOString(),
  };
}
