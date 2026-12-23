import {
  EMAIL_MESSAGE,
  JOB_APPLICATION_CALL_NOTE_MAX,
  JOB_APPLICATION_COMPANY_MAX,
  JOB_APPLICATION_INDUSTRY_MAX,
  JOB_APPLICATION_LOCATION_MAX,
  JOB_APPLICATION_QUALIFICATION_MAX,
  PHONE_MESSAGE,
} from '@fa/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ApplicationSourceCountsQuery,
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

describe('ApplyDto optional profile (T-2481)', () => {
  const base = { name: 'Deepa', phone: '9876543210' };

  it('accepts the five fields trimmed, and a CTC typed as text on a multipart form', async () => {
    const { dto, problems } = await check({
      ...base,
      location: ' Pune ',
      qualification: ' B.Com ',
      industry: ' BPO ',
      currentCompany: ' Acme ',
      currentCtcPaise: '30000000',
    });
    expect(problems).toEqual({});
    expect(dto).toMatchObject({
      location: 'Pune',
      qualification: 'B.Com',
      industry: 'BPO',
      currentCompany: 'Acme',
      currentCtcPaise: 30000000,
    });
  });

  it('all five may be left out', async () => {
    const { dto, problems } = await check(base);
    expect(problems).toEqual({});
    expect(dto.location).toBeUndefined();
    expect(dto.currentCtcPaise).toBeUndefined();
  });

  it('an empty field (a multipart form sends every field) reads as null', async () => {
    const { dto, problems } = await check({
      ...base,
      location: '',
      qualification: '  ',
      industry: '',
      currentCompany: '',
      currentCtcPaise: '',
    });
    expect(problems).toEqual({});
    expect(dto).toMatchObject({
      location: null,
      qualification: null,
      industry: null,
      currentCompany: null,
      currentCtcPaise: null,
    });
  });

  it('a CTC of zero is kept, and the largest integer is accepted', async () => {
    expect(
      (await check({ ...base, currentCtcPaise: 0 })).dto.currentCtcPaise,
    ).toBe(0);
    expect(
      (await check({ ...base, currentCtcPaise: 2_147_483_647 })).problems,
    ).toEqual({});
  });

  it.each([
    [-1, 'The current CTC cannot be negative.'],
    ['-100', 'Enter the current CTC in whole paise.'],
    [10.5, 'Enter the current CTC in whole paise.'],
    ['12.5', 'Enter the current CTC in whole paise.'],
    ['abc', 'Enter the current CTC in whole paise.'],
    [2_147_483_648, 'The current CTC is too large.'],
  ])('refuses a CTC of %s', async (currentCtcPaise, message) => {
    const { problems } = await check({ ...base, currentCtcPaise });
    expect(problems.currentCtcPaise).toContain(message);
  });

  it.each([
    ['location', JOB_APPLICATION_LOCATION_MAX],
    ['qualification', JOB_APPLICATION_QUALIFICATION_MAX],
    ['industry', JOB_APPLICATION_INDUSTRY_MAX],
    ['currentCompany', JOB_APPLICATION_COMPANY_MAX],
  ])(
    '%s takes up to %i characters and refuses one more',
    async (field, max) => {
      expect(
        (await check({ ...base, [field]: 'a'.repeat(max) })).problems,
      ).toEqual({});
      const { problems } = await check({
        ...base,
        [field]: 'a'.repeat(max + 1),
      });
      expect(Object.keys(problems)).toEqual([field]);
    },
  );

  it('a text field given a number is refused', async () => {
    const { problems } = await check({ ...base, location: 12 });
    expect(Object.keys(problems)).toEqual(['location']);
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

describe('ApplyDto customFields (T-2511)', () => {
  const base = { name: 'Deepa', phone: '9876543210' };

  it('takes an object, or the JSON text of a multipart form', async () => {
    const answers = { f1: 'Home loans', f2: 3, f3: ['A', 'B'], f4: null };
    for (const customFields of [answers, JSON.stringify(answers)]) {
      const { dto, problems } = await check({ ...base, customFields });
      expect(problems).toEqual({});
      expect(dto.customFields).toEqual(answers);
    }
  });

  it('is optional: missing, null and blank text pass', async () => {
    expect((await check(base)).dto.customFields).toBeUndefined();
    for (const customFields of [null, '', '  ']) {
      const { dto, problems } = await check({ ...base, customFields });
      expect(problems).toEqual({});
      expect(dto.customFields).toBeNull();
    }
  });

  it.each(['not json', '[1]', '5', 7, ['x']])(
    'refuses %j with one sentence',
    async (customFields) => {
      const { problems } = await check({ ...base, customFields });
      expect(problems).toEqual({
        customFields: ['Custom fields must be an object.'],
      });
    },
  );
});

describe('ListJobApplicationsQuery everyone (T-2517)', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('reads %s', async (everyone, value) => {
    const { dto, problems } = await problemsOf(ListJobApplicationsQuery, {
      everyone,
    });
    expect(problems).toEqual({});
    expect(dto.everyone).toBe(value);
  });

  it('is left out by default', async () => {
    const { dto, problems } = await problemsOf(ListJobApplicationsQuery, {});
    expect(problems).toEqual({});
    expect(dto.everyone).toBeUndefined();
  });

  it.each(['1', 'yes', ''])('refuses %j', async (everyone) => {
    const { problems } = await problemsOf(ListJobApplicationsQuery, {
      everyone,
    });
    expect(Object.keys(problems)).toEqual(['everyone']);
  });

  it('the source counts do not take it, so their numbers stay in the own scope', async () => {
    const query = plainToInstance(ApplicationSourceCountsQuery, {
      everyone: 'true',
    });
    const errors = await validate(query, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((e) => e.property)).toEqual(['everyone']);
  });
});
