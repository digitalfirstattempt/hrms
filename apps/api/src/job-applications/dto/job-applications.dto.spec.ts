import {
  EMAIL_MESSAGE,
  JOB_APPLICATION_CALL_NOTE_MAX,
  PHONE_MESSAGE,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ApplyDto,
  ConvertAndSubmitDto,
  ListJobApplicationsQuery,
  SetCallStatusDto,
} from './job-applications.dto.js';

async function check(body: Record<string, unknown>) {
  const dto = plainToInstance(ApplyDto, body);
  const errors = await validate(dto, { whitelist: true });
  const problems = Object.fromEntries(
    errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
  );
  return { dto, problems };
}

describe('ApplyDto phone and email (T-2441a)', () => {
  it('stores the phone as 10 digits and the email lower-case', async () => {
    const { dto, problems } = await check({
      name: 'Deepa',
      phone: '0 98765 43210',
      email: ' Deepa@Example.test ',
    });
    expect(problems).toEqual({});
    expect(dto.phone).toBe('9876543210');
    expect(dto.email).toBe('deepa@example.test');
  });

  it('refuses a bad phone and a bad email with the shared sentences', async () => {
    const { problems } = await check({
      name: 'Deepa',
      phone: '5876543210',
      email: 'dëepa@example.test',
    });
    expect(problems).toEqual({
      phone: [PHONE_MESSAGE],
      email: [EMAIL_MESSAGE],
    });
  });

  it('needs the phone and clears an empty or null email', async () => {
    expect((await check({ name: 'Deepa' })).problems).toEqual({
      phone: [PHONE_MESSAGE],
    });
    for (const email of ['', '  ', null]) {
      const { dto, problems } = await check({
        name: 'Deepa',
        phone: '9876543210',
        email,
      });
      expect(problems).toEqual({});
      expect(dto.email).toBeNull();
    }
  });
});

async function problemsOf(
  cls: new () => object,
  body: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true });
  return {
    dto: dto as Record<string, unknown>,
    problems: Object.fromEntries(
      errors.map((e) => [e.property, Object.values(e.constraints ?? {})]),
    ),
  };
}

describe('SetCallStatusDto (T-2472)', () => {
  it.each(['NOT_CONNECTED', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED'])(
    'accepts %s with no note',
    async (status) => {
      const { problems } = await problemsOf(SetCallStatusDto, { status });
      expect(problems).toEqual({});
    },
  );

  it.each([
    'CALL_BACK_LATER',
    'DO_NOT_CONTACT',
    'interested',
    '',
    null,
    undefined,
  ])('refuses status %j with one sentence', async (status) => {
    const { problems } = await problemsOf(SetCallStatusDto, { status });
    expect(problems).toEqual({ status: ['Choose a call status.'] });
  });

  it('trims the note and turns an empty one into null', async () => {
    const trimmed = await problemsOf(SetCallStatusDto, {
      status: 'CONTACTED',
      note: '  call after 5  ',
    });
    expect(trimmed.dto.note).toBe('call after 5');
    for (const note of ['', '   ', null]) {
      const { dto, problems } = await problemsOf(SetCallStatusDto, {
        status: 'CONTACTED',
        note,
      });
      expect(problems).toEqual({});
      expect(dto.note).toBeNull();
    }
  });

  it('takes a note at the limit and refuses one over it', async () => {
    const at = await problemsOf(SetCallStatusDto, {
      status: 'CONTACTED',
      note: 'x'.repeat(JOB_APPLICATION_CALL_NOTE_MAX),
    });
    expect(at.problems).toEqual({});
    const over = await problemsOf(SetCallStatusDto, {
      status: 'CONTACTED',
      note: 'x'.repeat(JOB_APPLICATION_CALL_NOTE_MAX + 1),
    });
    expect(over.problems).toEqual({
      note: [
        `Keep the note under ${JOB_APPLICATION_CALL_NOTE_MAX} characters.`,
      ],
    });
  });
});

describe('ListJobApplicationsQuery callStatus (T-2472)', () => {
  it.each([
    'NOT_CONNECTED',
    'CONTACTED',
    'INTERESTED',
    'NOT_INTERESTED',
    'none',
  ])('accepts %s', async (callStatus) => {
    const { dto, problems } = await problemsOf(ListJobApplicationsQuery, {
      callStatus,
    });
    expect(problems).toEqual({});
    expect(dto.callStatus).toBe(callStatus);
  });

  it('leaves it out by default', async () => {
    const { dto, problems } = await problemsOf(ListJobApplicationsQuery, {});
    expect(problems).toEqual({});
    expect(dto.callStatus).toBeUndefined();
  });

  it.each(['NONE', 'CALL_BACK_LATER', ''])('refuses %j', async (callStatus) => {
    const { problems } = await problemsOf(ListJobApplicationsQuery, {
      callStatus,
    });
    expect(problems).toEqual({
      callStatus: ['Choose a call status to filter by.'],
    });
  });
});

describe('ConvertAndSubmitDto requirementId (T-2473)', () => {
  const base = { interestedConfirmed: true, channel: 'CALL' };
  it('is optional and must be a UUID', async () => {
    expect((await problemsOf(ConvertAndSubmitDto, base)).problems).toEqual({});
    expect(
      (
        await problemsOf(ConvertAndSubmitDto, {
          ...base,
          requirementId: '7f1c2a8e-4b4f-4c1e-9a43-0c2f5a1b2c3d',
        })
      ).problems,
    ).toEqual({});
    const bad = await problemsOf(ConvertAndSubmitDto, {
      ...base,
      requirementId: 'r-2',
    });
    expect(Object.keys(bad.problems)).toEqual(['requirementId']);
  });
});
