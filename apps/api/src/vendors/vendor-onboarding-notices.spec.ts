import type { Prisma } from '../generated/prisma/client.js';
import { vendorReplacementMessage } from '../notifications/replacement-notices.service.js';
import {
  notifyVendorOnboarding,
  notifyVendorReview,
  staffReviewMessage,
  vendorReviewMessage,
} from './vendor-onboarding-notices.js';

const notices = vi.hoisted(() => ({
  createNotifications: vi.fn(),
  createVendorNotifications: vi.fn(),
}));
vi.mock('../common/create-notifications.js', () => ({
  createNotifications: notices.createNotifications,
}));
vi.mock('../common/create-vendor-notifications.js', () => ({
  createVendorNotifications: notices.createVendorNotifications,
}));

describe('vendor review notices (T-2153, D-22153)', () => {
  it('words each step for the vendor, closing the staff text with a full stop', () => {
    expect(
      vendorReviewMessage({
        step: 'CORRECTION',
        key: 'r:1',
        label: 'PAN card',
        comment: ' The PAN is blurred ',
      }),
    ).toBe(
      'A correction was asked on PAN card: The PAN is blurred. Upload a corrected file under Document requests.',
    );
    expect(vendorReviewMessage({ step: 'APPROVED', key: 'e' })).toBe(
      'Your registration was approved. You can now see the jobs shared with you and put candidates forward.',
    );
    expect(
      vendorReviewMessage({ step: 'REJECTED', key: 'e', reason: 'No GST.' }),
    ).toBe('Your registration was rejected: No GST.');
  });

  it('names the vendor for staff', () => {
    const who = 'Deepa Agency (VEN-0007)';
    expect(staffReviewMessage(who, { step: 'APPROVED', key: 'e' })).toBe(
      'Deepa Agency (VEN-0007) was approved.',
    );
    expect(
      staffReviewMessage(who, {
        step: 'CORRECTION',
        key: 'r',
        label: 'Bank proof',
        comment: 'x',
      }),
    ).toBe('A correction was asked of Deepa Agency (VEN-0007) on Bank proof.');
  });

  it('a vendor replacement reminder of a job not shared with it names only its candidate', () => {
    expect(vendorReplacementMessage('Deepa', null, 3)).toBe(
      'A replacement for Deepa, who left a placement, is due in 3 days or less.',
    );
    expect(vendorReplacementMessage('Deepa', null, 0)).toBe(
      'A replacement for Deepa, who left a placement, is due today or overdue.',
    );
  });
});

describe('closing staff text as a sentence', () => {
  it('adds one full stop only when the text has no end punctuation, after trimming', () => {
    const reject = (reason: string) =>
      vendorReviewMessage({ step: 'REJECTED', key: 'e', reason });
    expect(reject('Missing PAN')).toBe(
      'Your registration was rejected: Missing PAN.',
    );
    expect(reject('  PAN  ')).toBe('Your registration was rejected: PAN.');
    expect(reject('Bad scan!')).toBe(
      'Your registration was rejected: Bad scan!',
    );
    expect(reject('Is it valid?')).toBe(
      'Your registration was rejected: Is it valid?',
    );
    expect(reject('Ends with a stop.  ')).toBe(
      'Your registration was rejected: Ends with a stop.',
    );
  });

  it('closes the staff rejection sentence the same way', () => {
    expect(
      staffReviewMessage('Deepa Agency (VEN-0007)', {
        step: 'REJECTED',
        key: 'e',
        reason: 'No GST',
      }),
    ).toBe('Deepa Agency (VEN-0007) was rejected: No GST.');
  });
});

describe('notifyVendorOnboarding and notifyVendorReview (T-2089, T-2153)', () => {
  const vendorRow = {
    name: 'Asha Traders',
    code: 7,
    ownerId: 'mgr-1',
    agencyId: 'ag-1',
  };
  const vendor = { findUniqueOrThrow: vi.fn() };
  const user = { findFirst: vi.fn(), findMany: vi.fn() };
  const tx = { vendor, user } as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    vi.clearAllMocks();
    vendor.findUniqueOrThrow.mockResolvedValue(vendorRow);
    user.findFirst.mockResolvedValue({ id: 'mgr-1' });
    user.findMany.mockResolvedValue([]);
    notices.createNotifications.mockResolvedValue(0);
    notices.createVendorNotifications.mockResolvedValue(0);
  });

  it('REGISTERED tells the active owning manager of the vendor agency once, with the padded code', async () => {
    await notifyVendorOnboarding(tx, 'v-1', 'REGISTERED');
    expect(vendor.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: 'v-1' },
      select: { name: true, code: true, ownerId: true, agencyId: true },
    });
    expect(user.findFirst).toHaveBeenCalledWith({
      where: { agencyId: 'ag-1', id: 'mgr-1', archivedAt: null },
      select: { id: true },
    });
    expect(user.findMany).not.toHaveBeenCalled();
    expect(notices.createNotifications).toHaveBeenCalledWith(
      tx,
      [
        {
          userId: 'mgr-1',
          kind: 'VENDOR_REGISTERED',
          documentKey: 'vendor-registered:v-1',
          message:
            'Asha Traders (VEN-0007) registered with its KYC documents. Give it a portal login so it can submit for approval.',
        },
      ],
      { skipDuplicates: true },
    );
  });

  it('SUBMITTED asks for the approval review with its own kind, key and sentence', async () => {
    await notifyVendorOnboarding(tx, 'v-1', 'SUBMITTED');
    expect(notices.createNotifications.mock.calls[0][1]).toEqual([
      {
        userId: 'mgr-1',
        kind: 'VENDOR_APPROVAL_ASKED',
        documentKey: 'vendor-submitted:v-1',
        message:
          'Asha Traders (VEN-0007) submitted for approval. Its review can start.',
      },
    ]);
  });

  it('falls back to every active Owner of the vendor agency when the manager is archived or gone', async () => {
    user.findFirst.mockResolvedValue(null);
    user.findMany.mockResolvedValue([{ id: 'boss-1' }, { id: 'boss-2' }]);
    await notifyVendorOnboarding(tx, 'v-1', 'SUBMITTED');
    expect(user.findMany).toHaveBeenCalledWith({
      where: { agencyId: 'ag-1', role: 'BOSS', archivedAt: null },
      select: { id: true },
    });
    expect(
      notices.createNotifications.mock.calls[0][1].map(
        (n: { userId: string }) => n.userId,
      ),
    ).toEqual(['boss-1', 'boss-2']);
  });

  it('with no manager and no active Owner it writes an empty list and does not fail', async () => {
    user.findFirst.mockResolvedValue(null);
    await expect(
      notifyVendorOnboarding(tx, 'v-1', 'REGISTERED'),
    ).resolves.toBeUndefined();
    expect(notices.createNotifications.mock.calls[0][1]).toEqual([]);
  });

  it('a vendor that does not exist rejects and tells nobody', async () => {
    vendor.findUniqueOrThrow.mockRejectedValue(new Error('No Vendor found'));
    await expect(
      notifyVendorOnboarding(tx, 'v-x', 'REGISTERED'),
    ).rejects.toThrow('No Vendor found');
    expect(notices.createNotifications).not.toHaveBeenCalled();
  });

  it('a rejection writes the staff bell row and the vendor notice under one key', async () => {
    await notifyVendorReview(tx, 'v-1', {
      step: 'REJECTED',
      key: 'ev-3',
      reason: 'Missing PAN',
    });
    expect(notices.createNotifications).toHaveBeenCalledWith(
      tx,
      [
        {
          userId: 'mgr-1',
          kind: 'VENDOR_REJECTED',
          documentKey: 'vendor-rejected:ev-3',
          message: 'Asha Traders (VEN-0007) was rejected: Missing PAN.',
        },
      ],
      { skipDuplicates: true },
    );
    expect(notices.createVendorNotifications).toHaveBeenCalledWith(tx, [
      {
        vendorId: 'v-1',
        kind: 'VENDOR_REJECTED',
        documentKey: 'vendor-rejected:ev-3',
        message: 'Your registration was rejected: Missing PAN.',
      },
    ]);
  });

  it('a correction asked and an approval use their own kinds, and the vendor never reads a staff name', async () => {
    await notifyVendorReview(tx, 'v-1', {
      step: 'CORRECTION',
      key: 'r:2',
      label: 'PAN card',
      comment: 'Blurred',
    });
    expect(notices.createNotifications.mock.calls[0][1][0]).toMatchObject({
      kind: 'VENDOR_CORRECTION_ASKED',
      documentKey: 'vendor-correction:r:2',
      message: 'A correction was asked of Asha Traders (VEN-0007) on PAN card.',
    });
    expect(notices.createVendorNotifications.mock.calls[0][1][0]).toEqual({
      vendorId: 'v-1',
      kind: 'VENDOR_CORRECTION_ASKED',
      documentKey: 'vendor-correction:r:2',
      message:
        'A correction was asked on PAN card: Blurred. Upload a corrected file under Document requests.',
    });
    await notifyVendorReview(tx, 'v-1', { step: 'APPROVED', key: 'ev-4' });
    expect(notices.createNotifications.mock.calls[1][1][0]).toMatchObject({
      kind: 'VENDOR_APPROVED',
      documentKey: 'vendor-approved:ev-4',
      message: 'Asha Traders (VEN-0007) was approved.',
    });
    expect(notices.createVendorNotifications.mock.calls[1][1][0]).toMatchObject(
      {
        kind: 'VENDOR_APPROVED',
        documentKey: 'vendor-approved:ev-4',
      },
    );
  });

  it('still writes the vendor notice when no staff member can be told', async () => {
    user.findFirst.mockResolvedValue(null);
    await notifyVendorReview(tx, 'v-1', { step: 'APPROVED', key: 'ev-4' });
    expect(notices.createNotifications.mock.calls[0][1]).toEqual([]);
    expect(notices.createVendorNotifications).toHaveBeenCalledTimes(1);
  });
});
