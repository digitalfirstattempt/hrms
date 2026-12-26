import {
  lockNewestConverted,
  writeCallStatus,
} from './application-call-status.js';

function setup() {
  return {
    jobApplication: { update: vi.fn().mockResolvedValue({}) },
    jobApplicationCallChange: { create: vi.fn().mockResolvedValue({}) },
    jobApplicationPick: { create: vi.fn().mockResolvedValue({}) },
  };
}

describe('writeCallStatus (T-2472, T-2542)', () => {
  it('the status it already has writes nothing, even when nobody picked it', async () => {
    const tx = setup();
    await expect(
      writeCallStatus(
        tx as never,
        'u-1',
        'x',
        { callStatus: 'INTERESTED', pickedById: null },
        { status: 'INTERESTED', note: 'again' },
      ),
    ).resolves.toBe(false);
    expect(tx.jobApplication.update).not.toHaveBeenCalled();
    expect(tx.jobApplicationCallChange.create).not.toHaveBeenCalled();
    expect(tx.jobApplicationPick.create).not.toHaveBeenCalled();
  });

  it('a first call writes the status, the log row and the pick with one time', async () => {
    const tx = setup();
    await expect(
      writeCallStatus(
        tx as never,
        'u-1',
        'x',
        { callStatus: null, pickedById: null },
        { status: 'CONTACTED', note: null },
      ),
    ).resolves.toBe(true);
    const data = tx.jobApplication.update.mock.calls[0]?.[0].data;
    expect(data).toEqual({
      callStatus: 'CONTACTED',
      callStatusAt: expect.any(Date),
      callStatusById: 'u-1',
      pickedById: 'u-1',
      pickedAt: data.callStatusAt,
    });
    expect(tx.jobApplicationCallChange.create).toHaveBeenCalledWith({
      data: {
        applicationId: 'x',
        fromStatus: null,
        toStatus: 'CONTACTED',
        note: null,
        changedById: 'u-1',
      },
    });
    expect(tx.jobApplicationPick.create).toHaveBeenCalledWith({
      data: { applicationId: 'x', pickedById: 'u-1' },
    });
  });

  it('an existing pick is never changed', async () => {
    const tx = setup();
    await writeCallStatus(
      tx as never,
      'u-1',
      'x',
      { callStatus: 'INTERESTED', pickedById: 'u-9' },
      { status: 'NOT_INTERESTED', note: 'No' },
    );
    const data = tx.jobApplication.update.mock.calls[0]?.[0].data;
    expect(data).not.toHaveProperty('pickedById');
    expect(data).not.toHaveProperty('pickedAt');
    expect(tx.jobApplicationPick.create).not.toHaveBeenCalled();
  });
});

describe('lockNewestConverted (T-2542, D-22542)', () => {
  it('locks only the most recently converted application of the candidate', async () => {
    const row = { id: 'x', callStatus: null, pickedById: 'u-9' };
    const $queryRaw = vi.fn().mockResolvedValue([row]);
    await expect(
      lockNewestConverted({ $queryRaw } as never, 'c-1'),
    ).resolves.toBe(row);
    const [sql, ...params] = $queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(sql.join('?').replace(/\s+/g, ' ')).toContain(
      'WHERE "candidateId" = ? ORDER BY "convertedAt" DESC, "id" DESC LIMIT 1 FOR UPDATE',
    );
    expect(params).toEqual(['c-1']);
  });

  it('is null for a candidate with no application', async () => {
    const $queryRaw = vi.fn().mockResolvedValue([]);
    await expect(
      lockNewestConverted({ $queryRaw } as never, 'c-1'),
    ).resolves.toBeNull();
  });
});
