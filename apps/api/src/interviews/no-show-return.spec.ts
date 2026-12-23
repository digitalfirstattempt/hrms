import {
  cancelRoundRequest,
  droppedByNoShow,
  isNoShowNote,
  isResultNote,
} from './no-show-return.js';

describe('isNoShowNote (T-2509)', () => {
  it.each([
    [1, 'Round 1: Not attended. Ill', true],
    [1, 'Round 1: Not attended', true],
    [1, 'Round 1: No show. Ill', true],
    [1, 'Approved request from Deepa: Round 1: Not attended. Ill', true],
    [1, 'Round 1: Not attended. Line one\nline two', true],
    [1, 'Round 11: Not attended. Ill', false],
    [11, 'Round 1: Not attended. Ill', false],
    [1, 'Round 1: Not attended properly', false],
    [1, 'Round 1: Rejected. Not attended', false],
    [1, 'He missed Round 1: Not attended', false],
    [1, '', false],
    [1, null, false],
  ])('round %i, note %j: %s', (round, note, expected) => {
    expect(isNoShowNote(round, note)).toBe(expected);
  });
});

describe('droppedByNoShow (T-2509)', () => {
  const run = async (row: object | null) => {
    const findFirst = vi.fn().mockResolvedValue(row);
    const tx = { submissionStageChange: { findFirst } };
    return { out: await droppedByNoShow(tx as never, 's1', 2), findFirst };
  };
  const NOTE = 'Round 2: Not attended. Ill';

  it('reads the latest move into Dropped, not a change within it', async () => {
    const { out, findFirst } = await run({
      toStatus: 'NO_SHOW',
      note: NOTE,
      noteEdits: [],
    });
    expect(out).toBe(true);
    expect(findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        submissionId: 's1',
        toStage: 'DROPPED',
        fromStage: { not: 'DROPPED' },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  });

  it('reads the note as first written when staff edited it', async () => {
    const edited = (note: string, previousNote: string) => ({
      toStatus: 'NO_SHOW',
      note,
      noteEdits: [{ previousNote }],
    });
    expect((await run(edited('Was ill', NOTE))).out).toBe(true);
    expect((await run(edited(NOTE, 'Never answers'))).out).toBe(false);
  });

  it('is false for another status, no note or no drop', async () => {
    for (const row of [
      { toStatus: 'REJECTED', note: NOTE, noteEdits: [] },
      { toStatus: null, note: NOTE, noteEdits: [] },
      { toStatus: 'NO_SHOW', note: null, noteEdits: [] },
      null,
    ]) {
      expect((await run(row)).out).toBe(false);
    }
  });
});

describe('cancelRoundRequest (T-2509, T-2509a)', () => {
  const run = async (
    request: object | null,
    count = 1,
    raisedBy: 'NO_SHOW' | 'RESULT' = 'NO_SHOW',
  ) => {
    const tx = {
      stageChangeRequest: {
        findFirst: vi.fn().mockResolvedValue(request),
        updateMany: vi.fn().mockResolvedValue({ count }),
      },
      stageRequestStatusChange: { create: vi.fn() },
    };
    await cancelRoundRequest(tx as never, {
      submissionId: 's1',
      round: 2,
      raisedBy,
      changedById: 'me',
      note: 'Rebooked',
    });
    return tx;
  };
  const asked = (note: string | null) => ({
    id: 'r1',
    statusChanges: [{ note }],
  });

  it('cancels the request of this round, guarded on Pending, with an audit row', async () => {
    const tx = await run(asked('Round 2: Not attended. Ill'));
    expect(tx.stageChangeRequest.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(tx.stageRequestStatusChange.create).toHaveBeenCalledWith({
      data: {
        requestId: 'r1',
        fromStatus: 'PENDING',
        toStatus: 'CANCELLED',
        changedById: 'me',
        note: 'Rebooked',
      },
    });
  });

  it('leaves no request, a hand-made one or another round alone', async () => {
    for (const request of [
      null,
      asked('Please drop'),
      asked(null),
      asked('Round 1: Not attended'),
      { id: 'r1', statusChanges: [] },
    ]) {
      const tx = await run(request);
      expect(tx.stageChangeRequest.updateMany).not.toHaveBeenCalled();
      expect(tx.stageRequestStatusChange.create).not.toHaveBeenCalled();
    }
  });

  it('logs nothing when it was decided meanwhile', async () => {
    const tx = await run(asked('Round 2: Not attended'), 0);
    expect(tx.stageRequestStatusChange.create).not.toHaveBeenCalled();
  });

  it.each(['Selected', 'Rejected. Weak English', 'Not interested. Pay'])(
    'cancels the request of a result: %s',
    async (text) => {
      const tx = await run(asked(`Round 2: ${text}`), 1, 'RESULT');
      expect(tx.stageChangeRequest.findFirst.mock.calls[0]?.[0].where).toEqual({
        submissionId: 's1',
        status: 'PENDING',
        OR: [
          { toStage: 'SELECTED', toStatus: null },
          { toStage: 'DROPPED', toStatus: 'REJECTED' },
          { toStage: 'DROPPED', toStatus: 'NOT_INTERESTED' },
          { toStage: 'INTERVIEW_COMPLETED', toStatus: 'SELECTED_HOLD' },
        ],
      });
      expect(tx.stageRequestStatusChange.create).toHaveBeenCalledTimes(1);
    },
  );

  it('leaves a hand-made request, another round and a No show alone when a result is undone', async () => {
    for (const note of [
      'Please select',
      'Round 1: Selected',
      'Round 2: Not attended. Ill',
      null,
    ]) {
      const tx = await run(asked(note), 1, 'RESULT');
      expect(tx.stageChangeRequest.updateMany).not.toHaveBeenCalled();
    }
  });
});

describe('isResultNote (T-2509a)', () => {
  it.each([
    [2, 'Round 2: Selected', true],
    [2, 'Round 2: Rejected. Weak English', true],
    [2, 'Round 2: Hold. Budget', true],
    [2, 'Round 12: Selected', false],
    [2, 'Round 2: Selected by the client', false],
    [2, 'Round 2: 2nd round done.', false],
    [2, '', false],
    [2, null, false],
  ])('round %i, note %j: %s', (round, note, expected) => {
    expect(isResultNote(round, note)).toBe(expected);
  });
});
