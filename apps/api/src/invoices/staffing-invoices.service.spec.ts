import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  APP_SETTINGS,
  CLIENT_NOT_APPROVED_MESSAGE,
  type AppSettingKey,
} from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { ClientBillingMinimumService } from '../clients/client-billing-minimum.service.js';
import type { ClientSiteBillingService } from '../clients/client-site-billing.service.js';
import type { FeeRevisionsService } from '../clients/fee-revisions.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InvoicesService } from './invoices.service.js';
import type { StaffingExtrasService } from './staffing-extras.service.js';
import { StaffingInvoicesService } from './staffing-invoices.service.js';

/**
 * The client checks every staffing route runs before it reads the month (T-2397, T-2399, D-22397): an archived client is
 * a 404 on the sites, the preview, the draft check and the raise; an unapproved client is a 409 already at the preview.
 * The real `InvoicesService.clientForBilling` runs on a mocked Prisma, so the `where` it sends is asserted too.
 */

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
// 19:00 UTC: already the next day in India, so a UTC/India mix-up in the month check would show.
const NOW = new Date('2026-10-13T19:00:00Z');
const OWNER = {
  agencyId: AGENCY,
  id: ME,
  role: 'BOSS' as const,
  reportsToId: null,
};
const MANAGER = { ...OWNER, role: 'MANAGER' as const };
const DTO = { clientId: CLIENT, month: '2026-09' };
const COMPANY = { gstin: '27AAPFU0939F1ZV', legalName: 'Deepa Staffing' };

const settings = {
  get: vi.fn((key: AppSettingKey) =>
    Promise.resolve(APP_SETTINGS[key].default),
  ),
} as unknown as AppSettingsService;

function clientRow(over: { approvalStatus?: string; gstin?: string | null }) {
  return {
    id: CLIENT,
    name: 'Deepa Textiles',
    approvalStatus: over.approvalStatus ?? 'APPROVED',
    gstin: over.gstin === undefined ? '27BBBBB1111B1Z5' : over.gstin,
    address: null,
    feeModel: 'PAYROLL_STAFFING',
    creditDays: null,
  };
}

function setup(client: ReturnType<typeof clientRow> | null) {
  const prisma = {
    companySettings: { findFirst: vi.fn().mockResolvedValue(COMPANY) },
    client: { findFirst: vi.fn().mockResolvedValue(client) },
    invoice: { findFirst: vi.fn(), findMany: vi.fn() },
  };
  const revisions = {
    partsOf: vi.fn().mockResolvedValue(null),
  } as unknown as FeeRevisionsService;
  const siteBilling = {
    modeOf: vi.fn(),
    allDetails: vi.fn(),
  } as unknown as ClientSiteBillingService;
  const invoices = new InvoicesService(
    prisma as unknown as PrismaService,
    settings,
    revisions,
  );
  const service = new StaffingInvoicesService(
    prisma as unknown as PrismaService,
    invoices,
    revisions,
    {} as unknown as ClientBillingMinimumService,
    settings,
    {} as unknown as StaffingExtrasService,
    siteBilling,
  );
  return { prisma, revisions, siteBilling, service };
}

function whereOf(prisma: ReturnType<typeof setup>['prisma']) {
  const args = prisma.client.findFirst.mock.calls[0] as
    [{ where: { AND: object[] } }] | undefined;
  expect(args).toBeDefined();
  return args ? args[0].where.AND : [];
}

describe('StaffingInvoicesService: an archived client (T-2397)', () => {
  it('is 404 on the preview, before the fee terms are read', async () => {
    const { prisma, revisions, service } = setup(null);
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      new NotFoundException('This client was not found.'),
    );
    expect(whereOf(prisma)).toContainEqual({ archivedAt: null });
    expect(whereOf(prisma)[0]).toEqual({ id: CLIENT });
    expect(revisions.partsOf).not.toHaveBeenCalled();
  });

  it('is 404 on the raise', async () => {
    const { prisma, revisions, service } = setup(null);
    await expect(service.raise(OWNER, DTO, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(whereOf(prisma)).toContainEqual({ archivedAt: null });
    expect(revisions.partsOf).not.toHaveBeenCalled();
  });

  it('is 404 on the draft check, so a staffing draft is refused too', async () => {
    const { service } = setup(null);
    await expect(service.assertDraftable(OWNER, DTO, NOW)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('is 404 on the sites, before the site billing is read', async () => {
    const { prisma, siteBilling, service } = setup(null);
    await expect(service.sites(OWNER, DTO)).rejects.toThrow(NotFoundException);
    expect(whereOf(prisma)).toContainEqual({ archivedAt: null });
    expect(siteBilling.modeOf).not.toHaveBeenCalled();
  });

  it('keeps the Manager scope beside the archive filter (out of scope is the same 404)', async () => {
    const { prisma, service } = setup(null);
    await expect(service.preview(MANAGER, DTO, NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(whereOf(prisma)).toEqual([
      { id: CLIENT },
      { managerId: ME },
      { archivedAt: null },
    ]);
  });
});

describe('StaffingInvoicesService: a client not approved yet (T-2399, D-22397a)', () => {
  it.each(['PENDING', 'REJECTED'])(
    'is 409 on the preview for a %s client, before Raise is pressed',
    async (approvalStatus) => {
      const { revisions, service } = setup(clientRow({ approvalStatus }));
      await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
        new ConflictException(CLIENT_NOT_APPROVED_MESSAGE),
      );
      expect(revisions.partsOf).not.toHaveBeenCalled();
    },
  );

  it('is 409 on the draft check', async () => {
    const { service } = setup(clientRow({ approvalStatus: 'PENDING' }));
    await expect(service.assertDraftable(OWNER, DTO, NOW)).rejects.toThrow(
      new ConflictException(CLIENT_NOT_APPROVED_MESSAGE),
    );
  });

  it('is 409 on the raise', async () => {
    const { service } = setup(clientRow({ approvalStatus: 'PENDING' }));
    await expect(service.raise(OWNER, DTO, NOW)).rejects.toThrow(
      new ConflictException(CLIENT_NOT_APPROVED_MESSAGE),
    );
  });

  it('comes before the missing-GSTIN check, so the pending approval is what the screen shows', async () => {
    const { service } = setup(
      clientRow({ approvalStatus: 'PENDING', gstin: null }),
    );
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      ConflictException,
    );
  });

  it('lets an approved client past the check (the next check, the GSTIN, answers)', async () => {
    const { service } = setup(clientRow({ gstin: null }));
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      new BadRequestException(
        "Add Deepa Textiles's GSTIN on the client before raising an invoice.",
      ),
    );
  });

  it('lets an approved client with a GSTIN reach the fee terms', async () => {
    const { revisions, service } = setup(clientRow({}));
    await expect(service.preview(OWNER, DTO, NOW)).rejects.toThrow(
      new BadRequestException('No fee terms were in force in that month.'),
    );
    expect(revisions.partsOf).toHaveBeenCalledWith(CLIENT, '2026-09');
  });

  it("says to set the agency's GSTIN without naming First Attempt when there is no company profile (T-2403)", async () => {
    const { prisma, service } = setup(clientRow({}));
    prisma.companySettings.findFirst.mockResolvedValue(null);
    const error: unknown = await service
      .preview(OWNER, DTO, NOW)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toBe(
      "Set your agency's GSTIN and state before raising an invoice. The Owner can do this on the Invoices page.",
    );
    expect(prisma.client.findFirst).not.toHaveBeenCalled();
  });
});
