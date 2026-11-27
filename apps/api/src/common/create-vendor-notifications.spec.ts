import { recipientOf } from '../notification-events/notification-email-runner.js';
import { createVendorNotifications } from './create-vendor-notifications.js';

const V = '00000000-0000-4000-8000-000000000001';
const AGENCY = '00000000-0000-4000-8000-0000000000aa';
const LOGIN = '00000000-0000-4000-8000-0000000000bb';

const notice = {
  vendorId: V,
  kind: 'VENDOR_APPROVED' as const,
  documentKey: 'vendor-approved:e1',
  message: 'Your registration was approved.',
};

describe('createVendorNotifications (T-2153, D-22153)', () => {
  let offKinds: ReturnType<typeof vi.fn>;
  let vendors: ReturnType<typeof vi.fn>;
  let rules: ReturnType<typeof vi.fn>;
  let write: ReturnType<typeof vi.fn>;
  let emails: ReturnType<typeof vi.fn>;
  let db: Parameters<typeof createVendorNotifications>[0];

  beforeEach(() => {
    offKinds = vi.fn().mockResolvedValue([]);
    vendors = vi
      .fn()
      .mockResolvedValue([
        { id: V, agencyId: AGENCY, archivedAt: null, logins: [{ id: LOGIN }] },
      ]);
    rules = vi.fn().mockResolvedValue([]);
    write = vi.fn(({ data }: { data: object[] }) => Promise.resolve(data));
    emails = vi.fn().mockResolvedValue({ count: 1 });
    db = {
      platformNotificationEvent: { findMany: offKinds },
      vendor: { findMany: vendors },
      notificationEventSetting: { findMany: rules },
      vendorNotification: { createManyAndReturn: write },
      notificationEmail: { createMany: emails },
    } as unknown as typeof db;
  });

  it('writes a portal notice and no email when the agency has no rule', async () => {
    await expect(createVendorNotifications(db, [notice])).resolves.toBe(1);
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [{ ...notice, hidden: false }],
        skipDuplicates: true,
      }),
    );
    expect(emails).not.toHaveBeenCalled();
  });

  it('emails a vendor popup kind to the main login by default, and not when the rule switches email off (T-2343)', async () => {
    const due = {
      ...notice,
      kind: 'VENDOR_PORTAL_PAYOUT_DUE' as const,
      documentKey: 'vendor-payout-due:p1',
    };
    await createVendorNotifications(db, [due]);
    expect(emails).toHaveBeenCalledWith({
      data: [
        {
          agencyId: AGENCY,
          vendorUserId: LOGIN,
          kind: 'VENDOR_PORTAL_PAYOUT_DUE',
          subject: 'Vendor payout reminder',
          text: due.message,
          cc: [],
        },
      ],
    });
    emails.mockClear();
    rules.mockResolvedValueOnce([
      {
        agencyId: AGENCY,
        kind: 'VENDOR_PORTAL_PAYOUT_DUE',
        inApp: true,
        email: false,
      },
    ]);
    await createVendorNotifications(db, [due]);
    expect(emails).not.toHaveBeenCalled();
  });

  it("queues the email to the main login, never with the rule's internal CC, when the rule switches email on", async () => {
    rules.mockResolvedValueOnce([
      {
        agencyId: AGENCY,
        kind: 'VENDOR_APPROVED',
        inApp: true,
        email: true,
        ccEmails: ['desk@example.test'],
      },
    ]);
    await createVendorNotifications(db, [notice]);
    expect(emails).toHaveBeenCalledWith({
      data: [
        {
          agencyId: AGENCY,
          vendorUserId: LOGIN,
          kind: 'VENDOR_APPROVED',
          subject: 'Vendor approved',
          text: notice.message,
          cc: [],
        },
      ],
    });
  });

  it('keeps the notice hidden when in-app is off and email on, and writes none when both are off', async () => {
    const rule = {
      agencyId: AGENCY,
      kind: 'VENDOR_APPROVED',
      inApp: false,
      email: true,
      ccEmails: [],
    };
    rules.mockResolvedValueOnce([rule]);
    await createVendorNotifications(db, [notice]);
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ data: [{ ...notice, hidden: true }] }),
    );
    write.mockClear();
    rules.mockResolvedValueOnce([{ ...rule, email: false }]);
    await expect(createVendorNotifications(db, [notice])).resolves.toBe(0);
    expect(write).not.toHaveBeenCalled();
  });

  it('writes nothing for a kind the platform switched off or for an archived vendor', async () => {
    offKinds.mockResolvedValueOnce([{ kind: 'VENDOR_APPROVED' }]);
    await expect(createVendorNotifications(db, [notice])).resolves.toBe(0);
    vendors.mockResolvedValueOnce([
      { id: V, agencyId: AGENCY, archivedAt: new Date(), logins: [] },
    ]);
    await expect(createVendorNotifications(db, [notice])).resolves.toBe(0);
    expect(write).not.toHaveBeenCalled();
  });

  it('a repeat written by skipDuplicates as nothing queues no email', async () => {
    rules.mockResolvedValueOnce([
      {
        agencyId: AGENCY,
        kind: 'VENDOR_APPROVED',
        inApp: true,
        email: true,
        ccEmails: [],
      },
    ]);
    write.mockResolvedValueOnce([]);
    await expect(createVendorNotifications(db, [notice])).resolves.toBe(0);
    expect(emails).not.toHaveBeenCalled();
  });
});

describe('recipientOf (T-2153)', () => {
  it('sends a staff email to the person and a vendor email to the main login, linking to the portal', () => {
    expect(
      recipientOf({
        kind: 'VENDOR_APPROVED',
        user: { email: 'deepa@example.test', archivedAt: null },
        vendorUser: null,
      }),
    ).toEqual({
      email: 'deepa@example.test',
      href: '/vendors/onboarding?state=APPROVED',
    });
    expect(
      recipientOf({
        kind: 'VENDOR_APPROVED',
        user: null,
        vendorUser: {
          email: 'vendor@example.test',
          disabledAt: null,
          vendor: { archivedAt: null },
        },
      }),
    ).toEqual({ email: 'vendor@example.test', href: '/vendor/notices' });
  });

  it('skips an archived person, an archived vendor or a switched-off login', () => {
    expect(
      recipientOf({
        kind: 'TASK_ASSIGNED',
        user: { email: 'a@example.test', archivedAt: new Date() },
        vendorUser: null,
      }),
    ).toBe('The person is archived.');
    expect(
      recipientOf({
        kind: 'VENDOR_APPROVED',
        user: null,
        vendorUser: {
          email: 'v@example.test',
          disabledAt: null,
          vendor: { archivedAt: new Date() },
        },
      }),
    ).toBe('The vendor is archived.');
    expect(
      recipientOf({
        kind: 'VENDOR_APPROVED',
        user: null,
        vendorUser: {
          email: 'v@example.test',
          disabledAt: new Date(),
          vendor: { archivedAt: null },
        },
      }),
    ).toBe('The vendor login is switched off.');
  });
});
