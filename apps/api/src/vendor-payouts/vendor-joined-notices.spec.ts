import {
  notifyVendorJoined,
  notifyVendorPayoutChange,
  vendorPayoutChangeKey,
  vendorPayoutChangeMessage,
  type VendorPayoutChangeDb,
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
  payout: {
    amountPaise: 4_998_050,
    dueDay: '2026-12-03',
    waitsForClient: false,
  },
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

  it('gives no fixed due day while the payout waits for the client (T-2507)', () => {
    const payout = { ...facts.payout, waitsForClient: true };
    const text =
      'Your payout is ₹49,980.50, due once the client pays and not before 3 Dec 2026.';
    expect(vendorJoinedMessage({ ...facts, payout })).toBe(
      `Deepa joined for Sales Executive on 3 Nov 2026. ${text}`,
    );
    expect(vendorPayoutPricedMessage({ ...facts, payout })).toContain(text);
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
    payout: {
      id: 'p-1',
      amountPaise: 1_500_000,
      dueDay: '2026-12-03',
      waitsForClient: false,
    },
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

describe('vendor payout change notices (the payout audit)', () => {
  it('says a payment was reversed, with the job when it is shared, and that the payout is cancelled when it is (T-2508)', () => {
    const change = {
      kind: 'PAYMENT_REVERSED',
      eventId: 'e-9',
      amountPaise: 1_000_000,
      cancelled: false,
    } as const;
    expect(vendorPayoutChangeKey(change)).toBe(
      'vendor-payout-payment-reversed:e-9',
    );
    const deepa = { candidateName: 'Deepa', jobTitle: 'Sales Executive' };
    expect(vendorPayoutChangeMessage(deepa, change)).toBe(
      'The payment of ₹10,000 for Deepa (Sales Executive) was reversed, so it no longer counts as paid. The amount is owed to you again.',
    );
    expect(
      vendorPayoutChangeMessage(
        { ...deepa, jobTitle: null },
        { ...change, cancelled: true },
      ),
    ).toBe(
      'The payment of ₹10,000 for Deepa was reversed, so it no longer counts as paid. The payout is cancelled because the candidate is no longer joined.',
    );
  });

  const facts = { candidateName: 'Deepa', jobTitle: 'Sales Executive' };

  it('keys each notice on its kind and the payout event, so one change tells once', () => {
    expect(
      vendorPayoutChangeKey({
        kind: 'SLAB_TIER',
        eventId: 'e-1',
        fromPaise: 1,
        toPaise: 2,
      }),
    ).toBe('vendor-payout-slab-tier:e-1');
    expect(vendorPayoutChangeKey({ kind: 'HELD', eventId: 'e-2' })).toBe(
      'vendor-payout-held:e-2',
    );
    expect(
      vendorPayoutChangeKey({ kind: 'CANCELLED_REPLACEMENT', eventId: 'e-3' }),
    ).toBe('vendor-payout-cancelled-replacement:e-3');
  });

  it('words every change with the vendor’s own amounts and never a client, fee or invoice', () => {
    const texts = [
      vendorPayoutChangeMessage(facts, {
        kind: 'SLAB_TIER',
        eventId: 'e',
        fromPaise: 100_000,
        toPaise: 300_000,
      }),
      vendorPayoutChangeMessage(facts, {
        kind: 'SLAB_MONTH',
        eventId: 'e',
        fromPaise: 300_000,
        toPaise: 100_000,
      }),
      vendorPayoutChangeMessage(facts, {
        kind: 'REPRICED',
        eventId: 'e',
        fromPaise: 400_000,
        toPaise: 500_050,
      }),
      vendorPayoutChangeMessage(facts, { kind: 'HELD', eventId: 'e' }),
      vendorPayoutChangeMessage(facts, { kind: 'RELEASED', eventId: 'e' }),
      vendorPayoutChangeMessage(facts, {
        kind: 'CANCELLED_REPLACEMENT',
        eventId: 'e',
      }),
    ];
    expect(texts).toEqual([
      "The payout for Deepa (Sales Executive) went up from ₹1,000 to ₹3,000: this month's joinings on the job reached a higher slab tier.",
      "The payout for Deepa (Sales Executive) is now ₹1,000 (was ₹3,000): the joining date moved to another month, so it is paid at that month's slab tier.",
      'The payout for Deepa (Sales Executive) is now ₹5,000.50 (was ₹4,000).',
      'The payout for Deepa (Sales Executive) is on hold: the candidate left within the replacement period. It is released once a replacement joins or the agency settles it.',
      'The hold on the payout for Deepa (Sales Executive) is lifted.',
      'Deepa (Sales Executive) replaces an earlier candidate whose payout stands, so this joining has no payout of its own. The payout amount we sent when Deepa joined no longer applies.',
    ]);
    for (const text of texts) {
      expect(text).not.toMatch(/invoice|client|fee/i);
    }
    expect(
      vendorPayoutChangeMessage(
        { candidateName: 'Deepa', jobTitle: null },
        { kind: 'RELEASED', eventId: 'e' },
      ),
    ).toBe('The hold on the payout for Deepa is lifted.');
    expect(
      vendorPayoutChangeMessage(facts, {
        kind: 'CANCELLED_SLAB',
        eventId: 'e',
      }),
    ).toBe(
      'The payout for Deepa (Sales Executive) is cancelled: the joining date moved to a month whose joinings on the job do not reach the first slab tier, so no payout is owed.',
    );
  });

  it('says a replacement is paid the rest of one full amount, naming nobody else (T-2545)', () => {
    expect(
      vendorPayoutChangeMessage(
        { candidateName: 'Deepa', jobTitle: null },
        {
          kind: 'SEAT_SHARE',
          eventId: 'e',
          fromPaise: 3_000_000,
          toPaise: 2_000_000,
        },
      ),
    ).toBe(
      'The payout for Deepa is now ₹20,000 (was ₹30,000): it replaces an earlier candidate whose payout keeps the rest, so the position is paid one full amount.',
    );
  });

  it('says an earlier payout is cut or cancelled because the replacement was already paid (T-2545)', () => {
    const who = { candidateName: 'Deepa', jobTitle: null };
    expect(
      vendorPayoutChangeMessage(who, {
        kind: 'SEAT_PAID',
        eventId: 'e',
        fromPaise: 3_000_000,
        toPaise: 2_000_000,
      }),
    ).toBe(
      'The payout for Deepa is now ₹20,000 (was ₹30,000): a replacement for this position was already paid the rest, so the position is paid one full amount.',
    );
    expect(
      vendorPayoutChangeMessage(who, {
        kind: 'CANCELLED_SEAT_PAID',
        eventId: 'e',
      }),
    ).toBe(
      'The payout for Deepa is cancelled: a replacement for this position was already paid, so nothing is left to pay for this joining.',
    );
    expect(
      vendorPayoutChangeMessage(who, { kind: 'HELD_SEAT', eventId: 'e' }),
    ).toBe(
      'The payout for Deepa is on hold: the replacement for this position left within the replacement period. It is released once another replacement joins or the agency settles it.',
    );
    expect(
      vendorPayoutChangeMessage(who, {
        kind: 'SEAT_REST',
        eventId: 'e',
        fromPaise: 1_000_000,
        toPaise: 2_000_000,
      }),
    ).toBe(
      'The payout for Deepa is now ₹20,000 (was ₹10,000): the earlier candidate of this position keeps less, so the position is paid one full amount.',
    );
    expect(
      vendorPayoutChangeMessage(who, {
        kind: 'BACK_AT_JOINED',
        eventId: 'e',
        fromPaise: 1_500_000,
        toPaise: 3_000_000,
      }),
    ).toBe(
      'The payout for Deepa is now ₹30,000 (was ₹15,000): the candidate for this position is back, so what was taken back for the earlier drop is paid again.',
    );
  });

  describe('notifyVendorPayoutChange', () => {
    const db = {
      vendorPayout: { findUnique: vi.fn() },
      vendorRequirement: { findMany: vi.fn() },
      vendorVisibilityOverride: { findMany: vi.fn() },
      platformNotificationEvent: { findMany: vi.fn() },
      vendor: { findMany: vi.fn() },
      notificationEventSetting: { findMany: vi.fn() },
      vendorNotification: { createManyAndReturn: vi.fn() },
      notificationEmail: { createMany: vi.fn() },
    };
    const run = (change: Parameters<typeof notifyVendorPayoutChange>[2]) =>
      notifyVendorPayoutChange(
        db as unknown as VendorPayoutChangeDb,
        'p-1',
        change,
      );

    beforeEach(() => {
      vi.clearAllMocks();
      db.vendorPayout.findUnique.mockResolvedValue({
        vendorId: 'v-1',
        joining: {
          submission: {
            candidate: { name: 'Deepa' },
            requirement: {
              id: 'r-1',
              title: 'Sales Executive',
              publishedToVendors: false,
            },
          },
        },
      });
      db.vendorRequirement.findMany.mockResolvedValue([]);
      db.vendorVisibilityOverride.findMany.mockResolvedValue([]);
      db.platformNotificationEvent.findMany.mockResolvedValue([]);
      db.vendor.findMany.mockResolvedValue([
        {
          id: 'v-1',
          agencyId: 'a-1',
          archivedAt: null,
          logins: [{ id: 'l-1' }],
        },
      ]);
      db.notificationEventSetting.findMany.mockResolvedValue([]);
      db.vendorNotification.createManyAndReturn.mockImplementation(
        ({ data }: { data: object[] }) => Promise.resolve(data),
      );
    });

    it("writes one notice to the payout's own vendor, keyed on the event, the job left out when not shared", async () => {
      expect(await run({ kind: 'HELD', eventId: 'e-1' })).toBe(1);
      expect(db.vendorPayout.findUnique.mock.calls[0][0].where).toEqual({
        id: 'p-1',
      });
      expect(
        db.vendorNotification.createManyAndReturn.mock.calls[0][0].data[0],
      ).toMatchObject({
        vendorId: 'v-1',
        kind: 'VENDOR_CANDIDATE_JOINED',
        documentKey: 'vendor-payout-held:e-1',
        message: expect.stringMatching(/^The payout for Deepa is on hold/),
      });
    });

    it('names the job when it is shared with the vendor', async () => {
      db.vendorRequirement.findMany.mockResolvedValue([
        { vendorId: 'v-1', requirementId: 'r-1' },
      ]);
      await run({ kind: 'RELEASED', eventId: 'e-2' });
      expect(
        db.vendorNotification.createManyAndReturn.mock.calls[0][0].data[0]
          .message,
      ).toBe('The hold on the payout for Deepa (Sales Executive) is lifted.');
    });

    it('writes nothing for a payout that is gone', async () => {
      db.vendorPayout.findUnique.mockResolvedValue(null);
      expect(await run({ kind: 'HELD', eventId: 'e-1' })).toBe(0);
      expect(db.vendorNotification.createManyAndReturn).not.toHaveBeenCalled();
    });
  });
});
