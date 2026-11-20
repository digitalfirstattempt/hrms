import type { Prisma } from '../generated/prisma/client.js';
import {
  agreementPublishedMessage,
  notifyAgreementPublished,
} from './vendor-agreement-notices.js';

const { vendorWrite, staffWrite } = vi.hoisted(() => ({
  vendorWrite: vi.fn(),
  staffWrite: vi.fn(),
}));
vi.mock('../common/create-vendor-notifications.js', () => ({
  createVendorNotifications: vendorWrite,
}));
vi.mock('../common/create-notifications.js', async (original) => ({
  ...(await original<typeof import('../common/create-notifications.js')>()),
  createNotifications: staffWrite,
}));

const A = 'agency-a';
const B = 'agency-b';
const vendorId = (n: number) => `v-${String(n).padStart(4, '0')}`;

function tx(vendorCount: number, rules: object[] = []) {
  const all = Array.from({ length: vendorCount }, (_, i) => ({
    id: vendorId(i),
    agencyId: i % 2 === 0 ? A : B,
  }));
  const vendors = vi.fn(
    ({ where, take }: { where: { id?: { gt: string } }; take: number }) =>
      Promise.resolve(
        all.filter((v) => !where.id || v.id > where.id.gt).slice(0, take),
      ),
  );
  const settings = vi.fn().mockResolvedValue(rules);
  const users = vi.fn().mockResolvedValue([{ id: 'u-1' }, { id: 'u-2' }]);
  return {
    db: {
      vendor: { findMany: vendors },
      notificationEventSetting: { findMany: settings },
      user: { findMany: users },
    } as unknown as Prisma.TransactionClient,
    vendors,
    settings,
    users,
  };
}

describe('notifyAgreementPublished (T-2201, D-22201)', () => {
  beforeEach(() => {
    vendorWrite.mockReset();
    staffWrite.mockReset();
    vendorWrite.mockImplementation((_db, notices: unknown[]) =>
      Promise.resolve(notices.length),
    );
    staffWrite.mockResolvedValue(2);
  });

  it('tells every active vendor once, in batches of 500, with one key per version', async () => {
    const { db, vendors } = tx(1201);
    await expect(notifyAgreementPublished(db, 4)).resolves.toBe(1201);
    expect(vendors).toHaveBeenCalledTimes(3);
    expect(vendors.mock.calls[0][0]).toMatchObject({
      where: { archivedAt: null, status: 'ACTIVE' },
      take: 500,
      orderBy: { id: 'asc' },
    });
    const told = vendorWrite.mock.calls.flatMap(
      ([, notices]) => notices as { vendorId: string }[],
    );
    expect(new Set(told.map((n) => n.vendorId)).size).toBe(1201);
    expect(told[0]).toEqual({
      vendorId: vendorId(0),
      kind: 'VENDOR_AGREEMENT_PUBLISHED',
      documentKey: 'vendor-agreement:4',
      message: agreementPublishedMessage(4),
    });
  });

  it('tells no staff when no agency rule names recipients', async () => {
    const { db, settings } = tx(3);
    await notifyAgreementPublished(db, 2);
    expect(settings).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          kind: 'VENDOR_AGREEMENT_PUBLISHED',
          agencyId: { in: [A, B] },
        }) as object,
      }),
    );
    expect(staffWrite).not.toHaveBeenCalled();
  });

  it("copies the notice once to each recipient a rule names, in that rule's agency", async () => {
    const { db, users } = tx(2, [
      { agencyId: A, recipientRoles: ['ACCOUNTS'], recipientUserIds: ['u-2'] },
    ]);
    await notifyAgreementPublished(db, 3);
    expect(users).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          agencyId: A,
          archivedAt: null,
          OR: [{ role: { in: ['ACCOUNTS'] } }, { id: { in: ['u-2'] } }],
        },
      }),
    );
    expect(staffWrite).toHaveBeenCalledTimes(1);
    expect(staffWrite.mock.calls[0][1]).toEqual(
      ['u-1', 'u-2'].map((userId) => ({
        userId,
        kind: 'VENDOR_AGREEMENT_PUBLISHED',
        documentKey: 'vendor-agreement:3',
        message: `Copy of a notice to your agency's vendors: ${agreementPublishedMessage(3)}`,
      })),
    );
    expect(staffWrite.mock.calls[0][2]).toEqual({ skipDuplicates: true });
  });

  it('tells nobody, staff included, when no vendor is active', async () => {
    const { db, settings } = tx(0);
    await expect(notifyAgreementPublished(db, 2)).resolves.toBe(0);
    expect(vendorWrite).not.toHaveBeenCalled();
    expect(settings).not.toHaveBeenCalled();
  });
});
