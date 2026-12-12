import {
  CONTACT_BULK_MAX,
  CONTACT_BULK_OUTCOMES,
  CONTACT_NOTE_MAX,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BulkCandidateContactDto } from './bulk-candidate-contact.dto.js';

/** The sentences the global pipe would answer with, by property, for a body. */
async function problems(body: unknown): Promise<Record<string, string[]>> {
  const errors = await validate(
    plainToInstance(BulkCandidateContactDto, body),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  return Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
}

const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const ok = {
  candidateIds: [ID(1), ID(2)],
  channel: 'CALL',
  outcome: 'NO_RESPONSE',
  note: 'Switched off',
};

describe('BulkCandidateContactDto (T-2458)', () => {
  it('takes a list of candidates, a channel, a bulk outcome and a reason', async () => {
    expect(await problems(ok)).toEqual({});
  });

  it('takes every bulk outcome', async () => {
    for (const outcome of CONTACT_BULK_OUTCOMES) {
      expect(await problems({ ...ok, outcome })).toEqual({});
    }
  });

  it.each(['INTERESTED', 'DO_NOT_CONTACT', 'MAYBE'])(
    'refuses %s in bulk',
    async (outcome) => {
      expect((await problems({ ...ok, outcome })).outcome).toEqual([
        'Choose No response, Not connected, Call back later, Not interested or Connected.',
      ]);
    },
  );

  it('refuses an empty list', async () => {
    expect((await problems({ ...ok, candidateIds: [] })).candidateIds).toEqual([
      'Choose the candidates to log the contact for.',
    ]);
  });

  it('refuses a missing list', async () => {
    const { candidateIds: _omit, ...rest } = ok;
    expect((await problems(rest)).candidateIds).toContain(
      'Choose the candidates to log the contact for.',
    );
  });

  it('takes exactly the cap and refuses one more', async () => {
    const at = Array.from({ length: CONTACT_BULK_MAX }, (_, i) => ID(i + 1));
    expect(await problems({ ...ok, candidateIds: at })).toEqual({});
    expect(
      (await problems({ ...ok, candidateIds: [...at, ID(999)] })).candidateIds,
    ).toEqual([
      `Log a contact for at most ${CONTACT_BULK_MAX} candidates at once.`,
    ]);
  });

  it('refuses an id that is not a UUID', async () => {
    expect(
      (await problems({ ...ok, candidateIds: [ID(1), 'nope'] })).candidateIds,
    ).toEqual(['Choose valid candidates.']);
  });

  it('needs a reason: missing, null or blank', async () => {
    for (const note of [undefined, null, '   ']) {
      expect((await problems({ ...ok, note })).note).toContain(
        'Give a reason for this outcome.',
      );
    }
  });

  it('trims the reason and caps its length', async () => {
    const dto = plainToInstance(BulkCandidateContactDto, {
      ...ok,
      note: '  Busy  ',
    });
    expect(dto.note).toBe('Busy');
    expect(
      (await problems({ ...ok, note: 'x'.repeat(CONTACT_NOTE_MAX + 1) })).note,
    ).toEqual([`A note can be at most ${CONTACT_NOTE_MAX} characters.`]);
    expect(
      await problems({ ...ok, note: 'x'.repeat(CONTACT_NOTE_MAX) }),
    ).toEqual({});
  });

  it('refuses an unknown channel and an unknown field', async () => {
    const out = await problems({ ...ok, channel: 'FAX', ownerId: ID(3) });
    expect(out.channel).toEqual(['Choose how you reached the candidates.']);
    expect(out.ownerId).toBeDefined();
  });
});
