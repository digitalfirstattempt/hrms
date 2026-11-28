import {
  BadRequestException,
  type INestApplication,
  type ValidationError,
  type ValidationPipe,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { configureApp } from '../app.setup.js';
import { MergeCandidatesDto } from '../candidates/dto/merge-candidates.dto.js';
import { ReverseCandidateContactDto } from '../candidates/dto/reverse-candidate-contact.dto.js';
import { UndoMergeDto } from '../candidates/dto/undo-merge.dto.js';
import {
  CreateOnboardingInviteDto,
  RejectOnboardingDto,
} from '../client-onboarding/dto/staff.dto.js';
import { DecideClientApprovalDto } from '../clients/dto/decide-client-approval.dto.js';
import { CreatePayrollCyclePolicyDto } from '../payroll-cycle-policy/dto/create-payroll-cycle-policy.dto.js';
import { RejectRequirementDto } from '../requirements/dto/reject-requirement.dto.js';
import { CreateReplacementDaysRequestDto } from '../requirements/dto/replacement-days-request.dto.js';
import { CreateRequirementStatusRequestDto } from '../requirements/dto/requirement-status-request.dto.js';
import { EditStageRemarkDto } from '../submissions/dto/edit-stage-remark.dto.js';
import { PayoutApprovalReasonDto } from '../vendor-payouts/dto/payout-approval-reason.dto.js';
import { RejectLiabilityDto } from '../vendor-payouts/dto/record-liability.dto.js';
import { PaginationQuery } from './pagination.query.js';
import { validationException } from './validation-errors.js';

function error(
  property: string,
  constraints?: Record<string, string>,
  children?: ValidationError[],
): ValidationError {
  return { property, constraints, children };
}

describe('validationException', () => {
  it('keeps message as the flat list and groups the same sentences by field', () => {
    const exception = validationException([
      error('name', { isNotEmpty: 'Enter the name.' }),
      error('email', { isEmail: 'Enter a valid email address.' }),
    ]);

    expect(exception.getStatus()).toBe(400);
    expect(exception.getResponse()).toEqual({
      statusCode: 400,
      message: ['Enter the name.', 'Enter a valid email address.'],
      error: 'Bad Request',
      fields: {
        name: ['Enter the name.'],
        email: ['Enter a valid email address.'],
      },
    });
  });

  it('names a nested property by its path', () => {
    const exception = validationException([
      error('items', undefined, [
        error('0', undefined, [
          error('qty', { min: 'Quantity must be 1 or more.' }),
        ]),
      ]),
    ]);

    expect(exception.getResponse()).toMatchObject({
      message: ['Quantity must be 1 or more.'],
      fields: { 'items.0.qty': ['Quantity must be 1 or more.'] },
    });
  });

  it('a missing value says only that it is missing, not its length rule (T-2400)', () => {
    const exception = validationException([
      error('reason', {
        maxLength: 'The reason can be at most 500 characters.',
        isNotEmpty: 'Give a reason.',
        isString: 'Give a reason.',
      }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      message: ['Give a reason.'],
      fields: { reason: ['Give a reason.'] },
    });
  });

  it('a wrong-kind value says only the type rule, not its range rules (T-2400)', () => {
    const exception = validationException([
      error('replacementDays', {
        max: 'Replacement days can be at most 3650.',
        min: 'Replacement days cannot be negative.',
        isInt: 'Enter the replacement days as a whole number.',
      }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      message: ['Enter the replacement days as a whole number.'],
    });
  });

  it('with no presence or type failure, the first written rule wins and only one is shown', () => {
    const exception = validationException([
      error('email', {
        matches: 'Use a company address.',
        maxLength: 'The email is too long.',
      }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      fields: { email: ['Use a company address.'] },
    });
  });

  it('within a tier a written sentence beats class-validator default text', () => {
    const exception = validationException([
      error('name', {
        maxLength: 'name must be shorter than or equal to 160 characters',
        isNotEmpty: 'Enter the agency name.',
        isString: 'name must be a string',
      }),
      error('code', {
        isString: 'code must be a string',
        isIn: 'Choose a valid code.',
      }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      fields: {
        name: ['Enter the agency name.'],
        code: ['Choose a valid code.'],
      },
    });
  });

  it('a presence default still beats a written length rule, so a missing value never reads as too long', () => {
    const exception = validationException([
      error('reason', {
        maxLength: 'The reason can be at most 500 characters.',
        isNotEmpty: 'reason should not be empty',
      }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      fields: { reason: ['reason should not be empty'] },
    });
  });

  it('keeps default text when it is all there is', () => {
    const exception = validationException([
      error('age', { isInt: 'age must be an integer number' }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      fields: { age: ['age must be an integer number'] },
    });
  });

  it('drops a repeat when the same path fails twice', () => {
    const exception = validationException([
      error('name', { isNotEmpty: 'Enter the name.' }),
      error('name', { isNotEmpty: 'Enter the name.' }),
    ]);
    expect(exception.getResponse()).toMatchObject({
      message: ['Enter the name.'],
      fields: { name: ['Enter the name.'] },
    });
  });

  it('skips properties with no constraints', () => {
    const exception = validationException([error('name')]);
    expect(exception.getResponse()).toMatchObject({
      message: ['One or more fields are not valid.'],
      fields: {},
    });
  });

  it('skips an empty constraints object', () => {
    const exception = validationException([error('name', {})]);
    expect(exception.getResponse()).toMatchObject({
      message: ['One or more fields are not valid.'],
      fields: {},
    });
  });

  it('never sends an empty message list', () => {
    const exception = validationException([]);
    expect(exception.getResponse()).toMatchObject({
      message: ['One or more fields are not valid.'],
    });
  });
});

/** The global pipe exactly as `configureApp` builds it (copied from money-bounds.dto.spec.ts). */
function productionPipe(): ValidationPipe {
  let pipe: ValidationPipe | undefined;
  const app = {
    setGlobalPrefix: () => undefined,
    use: () => undefined,
    useGlobalPipes: (p: ValidationPipe) => {
      pipe = p;
    },
    useGlobalFilters: () => undefined,
  } as unknown as INestApplication;
  configureApp(app);
  if (!pipe) throw new Error('configureApp registered no pipe');
  return pipe;
}

const pipe = productionPipe();

async function failures(
  metatype: new () => object,
  value: Record<string, unknown>,
  type: 'body' | 'query' = 'body',
): Promise<Record<string, string[]> | null> {
  try {
    await pipe.transform(value, { type, metatype });
    return null;
  } catch (caught) {
    if (!(caught instanceof BadRequestException)) throw caught;
    return (caught.getResponse() as { fields: Record<string, string[]> })
      .fields;
  }
}

describe('a missing reason gives only its required sentence (T-2400)', () => {
  const UUID = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
  it.each([
    [
      'payout hold / revoke-approval',
      PayoutApprovalReasonDto,
      {},
      'reason',
      'Give a reason.',
    ],
    ['liability reject', RejectLiabilityDto, {}, 'note', 'Give a reason.'],
    [
      'payroll cycle policy',
      CreatePayrollCyclePolicyDto,
      { effectiveFrom: '2026-12-01', cycleStartDay: 1 },
      'reason',
      'Say why the rules change.',
    ],
    [
      'stage-change edit',
      EditStageRemarkDto,
      { note: 'x' },
      'reason',
      'Say why the remark is being changed.',
    ],
    [
      'contact reverse',
      ReverseCandidateContactDto,
      {},
      'reason',
      'Give the reason for the reversal.',
    ],
    [
      'candidate merge',
      MergeCandidatesDto,
      { loserId: UUID },
      'reason',
      'Give the reason for the merge.',
    ],
    ['merge undo', UndoMergeDto, {}, 'reason', 'Give the reason for the undo.'],
    [
      'requirement reject',
      RejectRequirementDto,
      {},
      'reason',
      'Give a reason for the rejection.',
    ],
    [
      'requirement status request',
      CreateRequirementStatusRequestDto,
      { status: 'ON_HOLD' },
      'reason',
      'Give a reason for the request.',
    ],
    [
      'replacement days request',
      CreateReplacementDaysRequestDto,
      { replacementDays: 30 },
      'reason',
      'Give a reason for the request.',
    ],
    [
      'onboarding reject',
      RejectOnboardingDto,
      {},
      'reason',
      'Say why this submission is rejected.',
    ],
  ])('%s', async (_name, dto, body, field, sentence) => {
    const fields = await failures(dto, body);
    expect(fields?.[field]).toEqual([sentence]);
  });

  it.each([undefined, '', '   ', null])(
    'a reason of %j on hold is the one required sentence',
    async (reason) => {
      expect(await failures(PayoutApprovalReasonDto, { reason })).toEqual({
        reason: ['Give a reason.'],
      });
    },
  );

  it('a reason one past the limit is the length sentence alone', async () => {
    expect(
      await failures(PayoutApprovalReasonDto, { reason: 'x'.repeat(501) }),
    ).toEqual({
      reason: ['The reason can be at most 500 characters.'],
    });
  });

  it('a reason at the limit passes', async () => {
    expect(
      await failures(PayoutApprovalReasonDto, { reason: 'x'.repeat(500) }),
    ).toBeNull();
  });
});

describe('other stacked messages (T-2400)', () => {
  it('a non-numeric replacementDays gives one sentence, not three', async () => {
    const fields = await failures(CreateReplacementDaysRequestDto, {
      replacementDays: 'abc',
      reason: 'Client asked',
    });
    expect(fields).toEqual({
      replacementDays: ['Enter the replacement days as a whole number.'],
    });
  });

  it('replacementDays out of range gives its range sentence', async () => {
    expect(
      await failures(CreateReplacementDaysRequestDto, {
        replacementDays: -1,
        reason: 'Client asked',
      }),
    ).toEqual({ replacementDays: ['Replacement days cannot be negative.'] });
  });

  it.each([
    ['0', 'Page size must be 1 or more.'],
    ['101', 'Page size can be at most 100.'],
    ['abc', 'Page size must be a whole number.'],
  ])('pageSize=%s gives one sentence', async (pageSize, sentence) => {
    expect(await failures(PaginationQuery, { pageSize }, 'query')).toEqual({
      pageSize: [sentence],
    });
  });

  it('page=0 gives one sentence', async () => {
    expect(await failures(PaginationQuery, { page: '0' }, 'query')).toEqual({
      page: ['Page must be 1 or more.'],
    });
  });
});

describe('client onboarding invite and approval sentences (T-2400)', () => {
  it('a non-text companyHint is a written sentence, not class-validator text', async () => {
    expect(
      await failures(CreateOnboardingInviteDto, { companyHint: 12 }),
    ).toEqual({ companyHint: ['Write who the link is for as text.'] });
  });

  it('a long companyHint names the limit', async () => {
    expect(
      await failures(CreateOnboardingInviteDto, {
        companyHint: 'x'.repeat(161),
      }),
    ).toEqual({
      companyHint: ['Who the link is for can be at most 160 characters.'],
    });
  });

  it('a long email names the limit', async () => {
    const email = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.test`;
    const fields = await failures(CreateOnboardingInviteDto, { email });
    expect(fields?.email).toHaveLength(1);
    expect(fields?.email?.[0]).not.toMatch(/^email /);
  });

  it('a non-text onboarding reject reason is the required sentence', async () => {
    expect(await failures(RejectOnboardingDto, { reason: 5 })).toEqual({
      reason: ['Say why this submission is rejected.'],
    });
  });

  it('an onboarding reject reason past the limit names it', async () => {
    expect(
      await failures(RejectOnboardingDto, { reason: 'x'.repeat(501) }),
    ).toEqual({ reason: ['The reason can be at most 500 characters.'] });
  });

  it('a bad approval decision names the accepted values', async () => {
    expect(
      await failures(DecideClientApprovalDto, { decision: 'approve' }),
    ).toEqual({ decision: ['Choose a decision: APPROVED or REJECTED.'] });
  });

  it('an approval reason past the limit is a written sentence', async () => {
    const fields = await failures(DecideClientApprovalDto, {
      decision: 'REJECTED',
      reason: 'x'.repeat(5000),
    });
    expect(fields?.reason).toHaveLength(1);
    expect(fields?.reason?.[0]).toMatch(/^The reason can be at most \d+/);
  });

  it('a non-text approval reason is a written sentence', async () => {
    expect(
      await failures(DecideClientApprovalDto, {
        decision: 'REJECTED',
        reason: 7,
      }),
    ).toEqual({ reason: ['Write the reason as text.'] });
  });

  it('a valid approval passes', async () => {
    expect(
      await failures(DecideClientApprovalDto, { decision: 'APPROVED' }),
    ).toBeNull();
  });
});
