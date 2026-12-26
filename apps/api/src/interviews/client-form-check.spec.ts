import { ConflictException } from '@nestjs/common';
import {
  CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
  DROPPED_CLIENT_FORM_MESSAGE,
  type Stage,
} from '@fa/shared';
import {
  assertClientFormForMove,
  takeClientFormForMove,
} from './client-form-check.js';

const DETAILS = {
  email: 'deepa@example.com',
  education: 'B.Com',
  experienceMonths: 0,
  dateOfBirth: new Date('2000-03-31T00:00:00Z'),
};
const QUESTION = { id: 'f1', label: 'Shift', required: true };
const ANSWER = { fieldId: 'f1', label: 'Shift', type: 'TEXT', value: 'Day' };

function mock(
  over: {
    fields?: object[];
    answers?: object[] | null;
    filledAt?: Date | null;
    candidate?: object;
    rounds?: number;
    joining?: boolean;
  } = {},
) {
  return {
    submission: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        clientFieldAnswers: over.answers ?? null,
        clientFormFilledAt: over.filledAt ?? null,
        candidate: { ...DETAILS, ...over.candidate },
        requirement: {
          client: { submissionCustomFields: over.fields ?? [QUESTION] },
        },
        interviews: Array.from({ length: over.rounds ?? 0 }, () => ({
          id: 'i',
        })),
        joining: over.joining ? { id: 'j' } : null,
      }),
      update: vi.fn().mockResolvedValue({}),
    },
  };
}
const take = (db: ReturnType<typeof mock>, from: Stage, to: Stage) =>
  takeClientFormForMove(db as never, { submissionId: 's1', from, to });
const refusal = async (run: Promise<unknown>) => {
  const error: unknown = await run.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
};

describe('takeClientFormForMove (T-2535, D-22533)', () => {
  it.each<Stage>(['INTERVIEW_COMPLETED', 'SELECTED', 'JOINED'])(
    'refuses Interested to %s with the form not filled, naming the question',
    async (to) => {
      const db = mock();
      expect(await refusal(take(db, 'INTERESTED', to))).toMatchObject({
        code: CLIENT_FIELDS_REQUIRED_FOR_INTERVIEW,
        fieldIds: ['f1'],
        details: [],
      });
      expect(db.submission.update).not.toHaveBeenCalled();
    },
  );

  it('refuses a blank candidate detail though every question is answered (T-2540)', async () => {
    const db = mock({ answers: [ANSWER], candidate: { email: null } });
    expect(await refusal(take(db, 'SCREENING', 'SELECTED'))).toMatchObject({
      message:
        "The client form needs the candidate's email. Fill it in before the interview.",
      fieldIds: [],
      details: ['email'],
    });
  });

  it('lets a filled form through and keeps its time', async () => {
    const db = mock({ answers: [ANSWER] });
    await take(db, 'INTERESTED', 'SELECTED');
    expect(db.submission.update).not.toHaveBeenCalled();
  });

  it('marks the form filled at a client that asks nothing, once', async () => {
    const db = mock({ fields: [] });
    await take(db, 'INTERESTED', 'SELECTED');
    expect(db.submission.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: { clientFormFilledAt: expect.any(Date) as Date },
    });
    const again = mock({ fields: [], filledAt: new Date() });
    await take(again, 'INTERESTED', 'SELECTED');
    expect(again.submission.update).not.toHaveBeenCalled();
  });

  it.each<[Stage, Stage]>([
    ['INTERESTED', 'SCREENING'],
    ['INTERESTED', 'DROPPED'],
    ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'],
    ['INTERVIEW_COMPLETED', 'SELECTED'],
    ['SELECTED', 'JOINED'],
  ])('reads nothing for %s to %s', async (from, to) => {
    const db = mock();
    await take(db, from, to);
    expect(db.submission.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('tells a dropped candidate with no interview to be moved back first, with no code', async () => {
    const body = await refusal(take(mock(), 'DROPPED', 'SELECTED'));
    expect(body).toMatchObject({ message: DROPPED_CLIENT_FORM_MESSAGE });
    expect(body).not.toHaveProperty('code');
  });

  it('lets a dropped candidate back with a round, a joining or a filled form', async () => {
    await take(mock({ rounds: 1 }), 'DROPPED', 'SELECTED');
    await take(mock({ joining: true }), 'DROPPED', 'JOINED');
    await take(mock({ answers: [ANSWER] }), 'DROPPED', 'INTERVIEW_COMPLETED');
  });
});

describe('assertClientFormForMove', () => {
  it('checks without marking the form filled', async () => {
    const db = mock({ fields: [] });
    await assertClientFormForMove(db as never, {
      submissionId: 's1',
      from: 'INTERESTED',
      to: 'SELECTED',
    });
    expect(db.submission.update).not.toHaveBeenCalled();
  });
});
