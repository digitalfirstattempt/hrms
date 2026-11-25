import { CONTACT_NOTE_MAX, CONTACT_OUTCOMES } from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCandidateContactDto } from './create-candidate-contact.dto.js';

/** The sentences the global pipe would answer with, for a body. */
async function problems(body: unknown): Promise<string[]> {
  const errors = await validate(
    plainToInstance(CreateCandidateContactDto, body),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

const REASON = 'Give a reason for this outcome.';
const others = CONTACT_OUTCOMES.filter((o) => o !== 'INTERESTED');

describe('CreateCandidateContactDto (T-1647, T-2355)', () => {
  it('lets Interested be logged without a reason, blank or with a note', async () => {
    expect(await problems({ channel: 'CALL', outcome: 'INTERESTED' })).toEqual(
      [],
    );
    expect(
      await problems({ channel: 'CALL', outcome: 'INTERESTED', note: null }),
    ).toEqual([]);
    expect(
      await problems({ channel: 'CALL', outcome: 'INTERESTED', note: '   ' }),
    ).toEqual([]);
    expect(
      await problems({ channel: 'CALL', outcome: 'INTERESTED', note: 'Keen' }),
    ).toEqual([]);
  });

  it('names every other outcome, Connected and Not interested included', () => {
    expect(others).toEqual(
      expect.arrayContaining([
        'NOT_INTERESTED',
        'CONTACTED',
        'NOT_CONNECTED',
        'NO_RESPONSE',
        'CALL_BACK_LATER',
        'DO_NOT_CONTACT',
      ]),
    );
    expect(others).toHaveLength(CONTACT_OUTCOMES.length - 1);
  });

  it.each(others)('refuses %s without a reason', async (outcome) => {
    for (const note of [undefined, null, '', '   ']) {
      expect(await problems({ channel: 'CALL', outcome, note })).toContain(
        REASON,
      );
    }
  });

  it.each(others)('accepts %s with a reason', async (outcome) => {
    expect(
      await problems({ channel: 'WHATSAPP', outcome, note: ' Wrong number ' }),
    ).toEqual([]);
  });

  it('trims the note and keeps the longest one, refusing one character more', async () => {
    const dto = plainToInstance(CreateCandidateContactDto, {
      channel: 'CALL',
      outcome: 'NOT_INTERESTED',
      note: '  Not looking  ',
    });
    expect(dto.note).toBe('Not looking');
    expect(
      await problems({
        channel: 'CALL',
        outcome: 'NOT_INTERESTED',
        note: 'x'.repeat(CONTACT_NOTE_MAX),
      }),
    ).toEqual([]);
    expect(
      await problems({
        channel: 'CALL',
        outcome: 'NOT_INTERESTED',
        note: 'x'.repeat(CONTACT_NOTE_MAX + 1),
      }),
    ).toEqual([`A note can be at most ${CONTACT_NOTE_MAX} characters.`]);
  });

  it('refuses an unknown outcome or channel without asking a reason', async () => {
    expect(await problems({ channel: 'CALL', outcome: 'MAYBE' })).toEqual([
      'Choose what came of it.',
    ]);
    expect(await problems({ channel: 'FAX', outcome: 'INTERESTED' })).toEqual([
      'Choose how you reached the candidate.',
    ]);
  });
});
