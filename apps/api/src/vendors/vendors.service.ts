import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { vendorScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { normalizePhone } from '../candidates/phone.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateVendorDto } from './dto/create-vendor.dto.js';
import type { ListVendorsQuery, VendorSort } from './dto/list-vendors.query.js';
import type { UpdateVendorDto } from './dto/update-vendor.dto.js';
import type { VendorPage, VendorResponse } from './dto/vendor.response.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const NOT_FOUND = 'This vendor was not found.';

/** The fields of `VendorResponse`. */
const VENDOR_SELECT = {
  id: true,
  code: true,
  name: true,
  city: true,
  contactName: true,
  contactPhone: true,
  contactEmail: true,
  gstin: true,
  payoutTerms: true,
  status: true,
  owner: { select: PERSON_SELECT },
  _count: { select: { candidates: { where: { archivedAt: null } } } },
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.VendorSelect;

type VendorRow = Prisma.VendorGetPayload<{ select: typeof VENDOR_SELECT }>;

const ORDER_BY: Record<VendorSort, Prisma.VendorOrderByWithRelationInput> = {
  name: { name: 'asc' },
  '-name': { name: 'desc' },
  code: { code: 'asc' },
  '-code': { code: 'desc' },
  createdAt: { createdAt: 'asc' },
  '-createdAt': { createdAt: 'desc' },
};

/** `VEN-0001`, `ven 12`, `0001` or `12` → the code number; anything else → `null`. */
export function parseVendorCode(q: string): number | null {
  const match = /^(?:VEN[-\s]?)?(\d{1,9})$/i.exec(q);
  return match ? Number(match[1]) : null;
}

/**
 * The manager to store, by the caller's role (like clients, D-016): the Owner names any active
 * Manager or themselves, and manages the vendor themselves when they name no one on create; a
 * Manager manages their own vendors and may not name someone else. `requested` is the body's
 * `ownerId`; `current` is the stored one on update.
 */
export function ownerIdFor(
  caller: Caller,
  requested: string | undefined,
  current?: string,
): string {
  if (caller.role === 'BOSS') return requested ?? current ?? caller.id;
  if (requested !== undefined && requested !== caller.id) {
    throw new ForbiddenException(
      'Only the Owner can give a vendor to another manager.',
    );
  }
  return caller.id;
}

function toResponse(row: VendorRow): VendorResponse {
  const { _count, archivedAt, createdAt, ...fields } = row;
  return {
    ...fields,
    candidatesCount: _count.candidates,
    createdAt: createdAt.toISOString(),
    archivedAt: archivedAt?.toISOString() ?? null,
  };
}

/**
 * Vendors, the partner agencies (T-307, D-038). Reads follow `vendorScope`, writes need an active
 * vendor in scope (else 404).
 */
@Injectable()
export class VendorsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active vendors in the caller's scope. */
  async list(caller: Caller, query: ListVendorsQuery): Promise<VendorPage> {
    const filters: Prisma.VendorWhereInput[] = [
      vendorScope(caller),
      { archivedAt: null },
    ];
    if (query.status) filters.push({ status: query.status });
    if (query.ownerId) filters.push({ ownerId: query.ownerId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const match: Prisma.VendorWhereInput[] = [
        { name: contains },
        { city: contains },
        { contactName: contains },
        { contactEmail: contains },
        { gstin: contains },
      ];
      // A number typed as `+91 98765-43210` is looked up in its stored form.
      const digits = normalizePhone(query.q) ?? query.q.replace(/\D/g, '');
      if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(query.q)) {
        match.push({ contactPhone: { contains: digits } });
      }
      const code = parseVendorCode(query.q);
      if (code !== null) match.push({ code });
      filters.push({ OR: match });
    }
    const where: Prisma.VendorWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendor.findMany({
        where,
        select: VENDOR_SELECT,
        orderBy: [ORDER_BY[query.sort], { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendor.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One vendor in scope, archived or not (so links to it keep working). */
  async findOne(caller: Caller, id: string): Promise<VendorResponse> {
    const row = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, vendorScope(caller)] },
      select: VENDOR_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  async create(caller: Caller, dto: CreateVendorDto): Promise<VendorResponse> {
    const ownerId = ownerIdFor(caller, dto.ownerId);
    await this.assertActiveManager(ownerId);
    const row = await this.prisma.vendor.create({
      data: { ...dto, ownerId, createdById: caller.id },
      select: VENDOR_SELECT,
    });
    return toResponse(row);
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateVendorDto,
  ): Promise<VendorResponse> {
    const current = await this.editable(caller, id);
    const ownerId = ownerIdFor(caller, dto.ownerId, current.ownerId);
    if (ownerId !== current.ownerId) await this.assertActiveManager(ownerId);
    const row = await this.prisma.vendor.update({
      where: { id },
      data: { ...dto, ownerId },
      select: VENDOR_SELECT,
    });
    return toResponse(row);
  }

  /**
   * Archives a vendor (never deletes). The candidates it submitted stay, with their vendor shown.
   */
  async archive(caller: Caller, id: string): Promise<VendorResponse> {
    await this.editable(caller, id);
    const row = await this.prisma.vendor.update({
      where: { id },
      data: { archivedAt: new Date() },
      select: VENDOR_SELECT,
    });
    return toResponse(row);
  }

  /** An active vendor in the caller's scope, or 404. Writes start here. */
  private async editable(caller: Caller, id: string) {
    const row = await this.prisma.vendor.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, vendorScope(caller)] },
      select: { id: true, ownerId: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** A vendor is managed by an active Manager or the Owner. */
  private async assertActiveManager(id: string) {
    const manager = await this.prisma.user.findFirst({
      where: { id, role: { in: ['MANAGER', 'BOSS'] }, archivedAt: null },
      select: { id: true },
    });
    if (!manager) {
      throw new BadRequestException(
        'Choose an active manager or the Owner to manage this vendor.',
      );
    }
  }
}
