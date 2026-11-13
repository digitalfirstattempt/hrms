import { createNotifications } from './create-notifications.js';

const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';

describe('createNotifications (T-788, D-124)', () => {
  let findMany: ReturnType<typeof vi.fn>;
  let createMany: ReturnType<typeof vi.fn>;
  let offKinds: ReturnType<typeof vi.fn>;
  let db: Parameters<typeof createNotifications>[0];

  beforeEach(() => {
    findMany = vi.fn();
    createMany = vi.fn().mockResolvedValue({ count: 1 });
    offKinds = vi.fn().mockResolvedValue([]);
    db = {
      user: { findMany },
      notification: { createMany },
      platformNotificationEvent: { findMany: offKinds },
    } as unknown as typeof db;
  });

  it('writes nothing for a kind the platform switched off (T-1633)', async () => {
    offKinds.mockResolvedValueOnce([{ kind: 'TASK_ASSIGNED' }]);
    findMany.mockResolvedValueOnce([{ id: A, mutedNotificationKinds: [] }]);
    await createNotifications(db, [
      { userId: A, kind: 'TASK_ASSIGNED', message: 'm' },
    ]);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('writes a row for a person who muted nothing', async () => {
    findMany.mockResolvedValueOnce([{ id: A, mutedNotificationKinds: [] }]);
    const rows = [{ userId: A, kind: 'TASK_ASSIGNED' as const, message: 'm' }];
    await expect(createNotifications(db, rows)).resolves.toBe(1);
    expect(createMany).toHaveBeenCalledWith({
      data: rows,
      skipDuplicates: undefined,
    });
  });

  it('writes no row for a kind the person muted, and keeps the others', async () => {
    findMany.mockResolvedValueOnce([
      { id: A, mutedNotificationKinds: ['MEETING_INVITED'] },
      { id: B, mutedNotificationKinds: [] },
    ]);
    await createNotifications(db, [
      { userId: A, kind: 'MEETING_INVITED', message: 'm' },
      { userId: B, kind: 'MEETING_INVITED', message: 'm' },
      { userId: A, kind: 'TASK_ASSIGNED', message: 'm' },
    ]);
    expect(createMany).toHaveBeenCalledWith({
      data: [
        { userId: B, kind: 'MEETING_INVITED', message: 'm' },
        { userId: A, kind: 'TASK_ASSIGNED', message: 'm' },
      ],
      skipDuplicates: undefined,
    });
  });

  it('writes nothing, not even an empty insert, when every row is muted', async () => {
    findMany.mockResolvedValueOnce([
      { id: A, mutedNotificationKinds: ['INTERVIEW_REMINDER'] },
    ]);
    await expect(
      createNotifications(db, [
        { userId: A, kind: 'INTERVIEW_REMINDER', message: 'm' },
      ]),
    ).resolves.toBe(0);
    expect(createMany).not.toHaveBeenCalled();
  });

  it('never drops a required kind, even when a mute is stored for it', async () => {
    findMany.mockResolvedValueOnce([
      { id: A, mutedNotificationKinds: ['LEAVE_ASKED', 'REWARD_GIVEN'] },
    ]);
    const rows = [
      { userId: A, kind: 'LEAVE_ASKED' as const, message: 'm' },
      { userId: A, kind: 'REWARD_GIVEN' as const, message: 'm' },
    ];
    await createNotifications(db, rows);
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: rows }),
    );
  });

  it('passes skipDuplicates through and does nothing for no rows', async () => {
    findMany.mockResolvedValueOnce([{ id: A, mutedNotificationKinds: [] }]);
    await createNotifications(
      db,
      [{ userId: A, kind: 'INTERVIEW_REMINDER', message: 'm' }],
      { skipDuplicates: true },
    );
    expect(createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    await expect(createNotifications(db, [])).resolves.toBe(0);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
