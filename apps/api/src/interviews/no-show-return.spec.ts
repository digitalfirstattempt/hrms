import {
  cancelRoundRequest,
  droppedByNoShow,
  isNoShowNote,
  isResultNote,
  isResultTakenBackNote,
  resultMoveOf,
  takenBackLabel,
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

  it('reads the latest move into Dropped, or the change within it to Not attended (T-2539)', async () => {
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
        OR: [
          { fromStage: { not: 'DROPPED' } },
          { toStatus: 'NO_SHOW', fromStatus: null },
          { toStatus: 'NO_SHOW', fromStatus: { not: 'NO_SHOW' } },
        ],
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

describe('resultMoveOf (T-2539, D-22533)', () => {
  const run = async (
    at: { stage: string; status: string | null },
    row: object | null,
    result: 'SELECTED' | 'REJECTED' | 'HOLD' = 'REJECTED',
  ) => {
    const findFirst = vi.fn().mockResolvedValue(row);
    const db = {
      submission: { findUniqueOrThrow: vi.fn().mockResolvedValue(at) },
      submissionStageChange: { findFirst },
    };
    return {
      out: await resultMoveOf(db as never, 's1', 2, result),
      findFirst,
    };
  };
  const REJECTED = { stage: 'DROPPED', status: 'REJECTED' };
  const row = (note: string | null, over: object = {}) => ({
    fromStage: 'INTERVIEW_SCHEDULED',
    fromStatus: 'SECOND_ROUND',
    note,
    noteEdits: [],
    ...over,
  });

  it.each([
    'Round 2: Rejected',
    'Round 2: Rejected. Weak English',
    'Approved request from Deepa: Round 2: Rejected. Weak English',
  ])('gives where the candidate was before the note %j', async (note) => {
    const { out, findFirst } = await run(REJECTED, row(note));
    expect(out).toEqual({
      before: { stage: 'INTERVIEW_SCHEDULED', status: 'SECOND_ROUND' },
    });
    // The latest row that changed the stage or the status, so a move between columns is passed over.
    expect(findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        submissionId: 's1',
        toStage: 'DROPPED',
        toStatus: 'REJECTED',
        OR: [
          { fromStage: { not: 'DROPPED' } },
          { fromStatus: null },
          { fromStatus: { not: 'REJECTED' } },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  });

  it('looks for the row out of any status when the result carries none', async () => {
    const { out, findFirst } = await run(
      { stage: 'SELECTED', status: null },
      row('Round 2: Selected'),
      'SELECTED',
    );
    expect(out).not.toBeNull();
    expect(findFirst.mock.calls[0]?.[0].where.OR).toEqual([
      { fromStage: { not: 'SELECTED' } },
      { fromStatus: { not: null } },
    ]);
  });

  it('reads the note as first written when staff edited it', async () => {
    const edited = (note: string, previousNote: string) =>
      row(note, { noteEdits: [{ previousNote }] });
    expect(
      (await run(REJECTED, edited('Weak', 'Round 2: Rejected. Weak'))).out,
    ).not.toBeNull();
    expect(
      (await run(REJECTED, edited('Round 2: Rejected', 'By phone'))).out,
    ).toBeNull();
  });

  it.each([
    ['another round', 'Round 1: Rejected. Weak'],
    ['another result', 'Round 2: Hold. Weak'],
    ['a person', 'He said no'],
    ['a person with no note', null],
  ])('is null when %s made the move', async (_who, note) => {
    expect((await run(REJECTED, row(note))).out).toBeNull();
  });

  it('is null with no such row, or a first row with no stage before it', async () => {
    expect((await run(REJECTED, null)).out).toBeNull();
    expect(
      (await run(REJECTED, row('Round 2: Rejected', { fromStage: null }))).out,
    ).toBeNull();
  });

  it.each([
    { stage: 'JOINED', status: null },
    { stage: 'DROPPED', status: 'NOT_INTERESTED' },
  ])(
    'reads no log when the candidate is at $stage / $status since',
    async (at) => {
      const { out, findFirst } = await run(at, row('Round 2: Rejected'));
      expect(out).toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    },
  );
});

describe('cancelRoundRequest (T-2509, T-2509a)', () => {
  const run = async (
    request: object | null,
    count = 1,
    raisedBy: 'NO_SHOW' | 'RESULT' | 'TAKEN_BACK' = 'NO_SHOW',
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

  it('finds a request that takes a result back by its note, whatever stage it asks for (T-2539)', async () => {
    const own = `Round 2: ${takenBackLabel('SELECTED')}. Wrong person`;
    const tx = await run(asked(own), 1, 'TAKEN_BACK');
    expect(tx.stageChangeRequest.findFirst.mock.calls[0]?.[0].where).toEqual({
      submissionId: 's1',
      status: 'PENDING',
    });
    expect(tx.stageRequestStatusChange.create).toHaveBeenCalledTimes(1);
    for (const note of [
      `Round 1: ${takenBackLabel('SELECTED')}`,
      'Round 2: Selected',
      null,
    ]) {
      const other = await run(asked(note), 1, 'TAKEN_BACK');
      expect(other.stageChangeRequest.updateMany).not.toHaveBeenCalled();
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

describe('isResultTakenBackNote (T-2560)', () => {
  it.each([
    ['Round 1: Result Selected taken back', true],
    ['Round 12: Result Not interested taken back. Wrong row.', true],
    ['Round 1: Selected', false],
    ['Round 1: Not attended. Never came.', false],
    ['Result Selected taken back', false],
    ['', false],
    [null, false],
  ])('%s: %s', (note, expected) => {
    expect(isResultTakenBackNote(note)).toBe(expected);
  });
});
