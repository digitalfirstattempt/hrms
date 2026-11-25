import {
  notifyVendorJoined,
  vendorJoinedKey,
  vendorJoinedMessage,
  vendorPayoutPricedKey,
  vendorPayoutPricedMessage,
  type VendorJoinedDb,
} from './vendor-joined-notices.js';

const facts = {
  candidateName: 'Deepa',
  jobTitle: 'Sales Executive',
  joiningDay: '2026-11-03',
  payout: { amountPaise: 4_998_050, dueDay: '2026-12-03' },
};

describe('vendor joined notice text (T-2341, D-22341)', () => {
  it('keys the joined notice on the joining and the priced one on the payout', () => {
    expect(vendorJoinedKey('j-1')).toBe('vendor-joined:j-1');
    expect(vendorPayoutPricedKey('p-1')).toBe('vendor-payout-priced:p-1');
  });

  it('names the candidate, the job, the joining day, the amount in rupees and the due day', () => {
    expect(vendorJoinedMessage(facts)).toBe(
      'Deepa joined for Sales Executive on 3 Nov 2026. Your payout is ₹49,980.50, due on 3 Dec 2026.',
    );
  });

  it('leaves the job out when it is not shared with the vendor', () => {
    expect(vendorJoinedMessage({ ...facts, jobTitle: null })).toBe(
      'Deepa joined on 3 Nov 2026. Your payout is ₹49,980.50, due on 3 Dec 2026.',
    );
  });

  it('says the amount is confirmed once the client is invoiced when there is no payout yet', () => {
    const text = vendorJoinedMessage({ ...facts, payout: null });
    expect(text).toBe(
      'Deepa joined for Sales Executive on 3 Nov 2026. Your payout for this joining is confirmed once the client is invoiced.',
    );
    expect(text).not.toContain('₹');
  });

  it('says the agency will confirm the payout for a vendor with no terms: no amount, no due day, no invoice (T-2341a)', () => {
    const text = vendorJoinedMessage({ ...facts, payout: null, noTerms: true });
    expect(text).toBe(
      'Deepa joined for Sales Executive on 3 Nov 2026. The agency will confirm your payout for this joining.',
    );
    expect(text).not.toContain('₹');
    expect(text).not.toContain('due on');
    expect(text).not.toContain('invoiced');
  });

  it('gives the priced amount in the second notice', () => {
    expect(vendorPayoutPricedMessage(facts)).toBe(
      'The payout for Deepa (Sales Executive), who joined on 3 Nov 2026, is now priced. Your payout is ₹49,980.50, due on 3 Dec 2026.',
    );
  });
});

describe('notifyVendorJoined', () => {
  const db = {
    vendorRequirement: { findMany: vi.fn() },
    vendorVisibilityOverride: { findMany: vi.fn() },
    platformNotificationEvent: { findMany: vi.fn() },
    vendor: { findMany: vi.fn() },
    notificationEventSetting: { findMany: vi.fn() },
    vendorNotification: { createManyAndReturn: vi.fn() },
    notificationEmail: { createMany: vi.fn() },
  };
  const joined = {
    vendorId: 'v-1',
    joiningId: 'j-1',
    candidateName: 'Deepa',
    joiningDay: '2026-11-03',
    requirement: {
      id: 'r-1',
      title: 'Sales Executive',
      publishedToVendors: false,
    },
    payout: { id: 'p-1', amountPaise: 1_500_000, dueDay: '2026-12-03' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    db.vendorRequirement.findMany.mockResolvedValue([]);
    db.vendorVisibilityOverride.findMany.mockResolvedValue([]);
    db.platformNotificationEvent.findMany.mockResolvedValue([]);
    db.vendor.findMany.mockResolvedValue([
      { id: 'v-1', agencyId: 'a-1', archivedAt: null, logins: [{ id: 'l-1' }] },
    ]);
    db.notificationEventSetting.findMany.mockResolvedValue([]);
    db.vendorNotification.createManyAndReturn.mockImplementation(
      ({ data }: { data: object[] }) => Promise.resolve(data),
    );
  });

  const written = () =>
    db.vendorNotification.createManyAndReturn.mock.calls[0][0].data[0];

  it('writes one VENDOR_CANDIDATE_JOINED notice keyed on the joining, with the job title only when shared', async () => {
    await notifyVendorJoined(db as unknown as VendorJoinedDb, joined);
    expect(written()).toMatchObject({
      vendorId: 'v-1',
      kind: 'VENDOR_CANDIDATE_JOINED',
      documentKey: 'vendor-joined:j-1',
      message:
        'Deepa joined on 3 Nov 2026. Your payout is ₹15,000, due on 3 Dec 2026.',
    });

    vi.clearAllMocks();
    db.vendorRequirement.findMany.mockResolvedValue([
      { vendorId: 'v-1', requirementId: 'r-1' },
    ]);
    await notifyVendorJoined(db as unknown as VendorJoinedDb, joined);
    expect(written().message).toContain('Sales Executive');
  });

  it('keys the priced notice on the payout', async () => {
    await notifyVendorJoined(db as unknown as VendorJoinedDb, {
      ...joined,
      priced: true,
    });
    expect(written()).toMatchObject({
      documentKey: 'vendor-payout-priced:p-1',
      message: expect.stringContaining('is now priced'),
    });
  });

  it('writes the pending notice with no amount under the joined key', async () => {
    await notifyVendorJoined(db as unknown as VendorJoinedDb, {
      ...joined,
      payout: null,
    });
    expect(written()).toMatchObject({
      documentKey: 'vendor-joined:j-1',
      message: expect.stringContaining('confirmed once the client is invoiced'),
    });
  });

  it('writes the no-terms notice under the joined key (T-2341a)', async () => {
    await notifyVendorJoined(db as unknown as VendorJoinedDb, {
      ...joined,
      payout: null,
      noTerms: true,
    });
    expect(written()).toMatchObject({
      kind: 'VENDOR_CANDIDATE_JOINED',
      documentKey: 'vendor-joined:j-1',
      message:
        'Deepa joined on 3 Nov 2026. The agency will confirm your payout for this joining.',
    });
  });
});
