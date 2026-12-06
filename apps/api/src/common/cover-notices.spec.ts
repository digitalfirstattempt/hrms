import type { NotificationDb } from './create-notifications.js';
import {
  notifyCover,
  coverNoticeRows,
  type CoverNotice,
} from './cover-notices.js';

const { createNotifications } = vi.hoisted(() => ({
  createNotifications: vi.fn(),
}));
vi.mock('./create-notifications.js', () => ({ createNotifications }));

const cover = (endsOn = '2026-12-31'): CoverNotice => ({
  id: 'c1',
  fromUser: { id: 'u-from', name: 'Deepa' },
  toUser: { id: 'u-to', name: 'Ravi' },
  endsOn: new Date(`${endsOn}T00:00:00.000Z`),
});

describe('coverNoticeRows', () => {
  it('writes two started notices for a job cover, one per person', () => {
    const rows = coverNoticeRows(
      cover(),
      { kind: 'REQUIREMENT_COVER', title: 'Backend Lead' },
      'started',
    );
    expect(rows).toEqual([
      {
        kind: 'REQUIREMENT_COVER',
        clientId: null,
        userId: 'u-to',
        documentKey: 'requirement-cover:c1:started',
        message: 'You cover Deepa on the job Backend Lead until 31 Dec 2026.',
      },
      {
        kind: 'REQUIREMENT_COVER',
        clientId: null,
        userId: 'u-from',
        documentKey: 'requirement-cover:c1:started',
        message: 'Ravi covers the job Backend Lead for you until 31 Dec 2026.',
      },
    ]);
  });

  it('carries the client id on both rows of a client cover', () => {
    const rows = coverNoticeRows(
      cover(),
      { kind: 'CLIENT_COVER', name: 'Acme Pvt Ltd', clientId: 'cl-9' },
      'started',
    );
    expect(rows.map((r) => r.clientId)).toEqual(['cl-9', 'cl-9']);
    expect(rows.map((r) => r.kind)).toEqual(['CLIENT_COVER', 'CLIENT_COVER']);
    expect(rows[0]?.message).toContain('the client Acme Pvt Ltd');
    expect(rows[1]?.message).toContain('the client Acme Pvt Ltd');
    expect(rows[0]?.documentKey).toBe('client-cover:c1:started');
  });

  it('leaves the client id null and names the vendor on a vendor cover', () => {
    const rows = coverNoticeRows(
      cover(),
      { kind: 'VENDOR_COVER', name: 'Vendor X' },
      'started',
    );
    expect(rows.map((r) => r.clientId)).toEqual([null, null]);
    expect(rows[0]?.message).toContain('the vendor Vendor X');
    expect(rows[0]?.documentKey).toBe('vendor-cover:c1:started');
  });

  it('writes the return notices with the people swapped when the cover ends', () => {
    const rows = coverNoticeRows(
      cover(),
      { kind: 'REQUIREMENT_COVER', title: 'Backend Lead' },
      'ended',
    );
    expect(rows).toEqual([
      {
        kind: 'REQUIREMENT_COVER',
        clientId: null,
        userId: 'u-from',
        documentKey: 'requirement-cover:c1:ended',
        message:
          'The cover by Ravi on the job Backend Lead has ended. It is back with you.',
      },
      {
        kind: 'REQUIREMENT_COVER',
        clientId: null,
        userId: 'u-to',
        documentKey: 'requirement-cover:c1:ended',
        message: 'Your cover of Deepa on the job Backend Lead has ended.',
      },
    ]);
    expect(new Set(rows.map((r) => r.documentKey)).size).toBe(1);
  });

  it('shows the stored business day, never a shifted UTC day', () => {
    const subject = { kind: 'VENDOR_COVER', name: 'V' } as const;
    expect(
      coverNoticeRows(cover('2026-01-01'), subject, 'started')[0]?.message,
    ).toContain('until 1 Jan 2026.');
    expect(
      coverNoticeRows(cover('2026-02-28'), subject, 'started')[0]?.message,
    ).toContain('until 28 Feb 2026.');
    expect(
      coverNoticeRows(cover('2026-12-31'), subject, 'started')[1]?.message,
    ).toContain('until 31 Dec 2026.');
  });
});

describe('coverNoticeRows leap day', () => {
  it('keeps 29 Feb in the notice of a cover that ends on a leap day', () => {
    const rows = coverNoticeRows(
      cover('2028-02-29'),
      { kind: 'VENDOR_COVER', name: 'V' },
      'started',
    );
    expect(rows[0]?.message).toBe(
      'You cover Deepa on the vendor V until 29 Feb 2028.',
    );
    expect(rows[1]?.message).toBe(
      'Ravi covers the vendor V for you until 29 Feb 2028.',
    );
  });

  it('does not mention the end day in the ended notices', () => {
    const rows = coverNoticeRows(
      cover('2028-02-29'),
      { kind: 'CLIENT_COVER', name: 'Acme', clientId: 'cl-1' },
      'ended',
    );
    expect(rows.every((r) => !r.message?.includes('2028'))).toBe(true);
    expect(rows.map((r) => r.documentKey)).toEqual([
      'client-cover:c1:ended',
      'client-cover:c1:ended',
    ]);
  });
});

describe('notifyCover', () => {
  beforeEach(() => createNotifications.mockReset());

  it('returns 0 when every row is a duplicate and still asks to skip duplicates', async () => {
    createNotifications.mockResolvedValue(0);
    const tx = {} as NotificationDb;

    await expect(
      notifyCover(tx, cover(), { kind: 'VENDOR_COVER', name: 'V' }, 'ended'),
    ).resolves.toBe(0);

    expect(createNotifications).toHaveBeenCalledWith(tx, expect.any(Array), {
      skipDuplicates: true,
    });
  });

  it('forwards the rows with skipDuplicates and returns the count written', async () => {
    createNotifications.mockResolvedValue(2);
    const tx = {} as NotificationDb;
    const subject = {
      kind: 'REQUIREMENT_COVER',
      title: 'Backend Lead',
    } as const;

    await expect(notifyCover(tx, cover(), subject, 'started')).resolves.toBe(2);

    expect(createNotifications).toHaveBeenCalledTimes(1);
    expect(createNotifications).toHaveBeenCalledWith(
      tx,
      coverNoticeRows(cover(), subject, 'started'),
      { skipDuplicates: true },
    );
  });
});
