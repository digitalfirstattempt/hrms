import { LeaveBalanceResponse } from '../../attendance/dto/leave.response.js';
import {
  LeavePolicyChangePage,
  LeavePolicyChangeResponse,
  LeaveTypeResponse,
} from './leave-policy.response.js';

/** The keys `@nestjs/swagger` stores `@ApiProperty` under (its `DECORATORS`, not exported). */
const DECORATORS = {
  API_MODEL_PROPERTIES: 'swagger/apiModelProperties',
  API_MODEL_PROPERTIES_ARRAY: 'swagger/apiModelPropertiesArray',
};

/** What the OpenAPI document says about each documented field of a response class. */
function documented(cls: { prototype: object }) {
  const keys = (
    Reflect.getMetadata(
      DECORATORS.API_MODEL_PROPERTIES_ARRAY,
      cls.prototype,
    ) as string[] | undefined
  )?.map((k) => k.replace(/^:/, ''));
  return Object.fromEntries(
    (keys ?? []).map((key) => [
      key,
      Reflect.getMetadata(
        DECORATORS.API_MODEL_PROPERTIES,
        cls.prototype,
        key,
      ) as Record<string, unknown>,
    ]),
  );
}

describe('leave response contract (T-762)', () => {
  it('documents the three leave type rules, the employee types as an enum list', () => {
    const fields = documented(LeaveTypeResponse);
    expect(Object.keys(fields)).toEqual(
      expect.arrayContaining([
        'carryForwardDays',
        'prorateFirstYear',
        'appliesToEmployeeTypes',
      ]),
    );
    expect(fields.appliesToEmployeeTypes).toMatchObject({
      type: 'array',
      isArray: true,
      items: { enum: ['FULL_TIME', 'INTERN'] },
    });
  });

  it('documents a change-log row with its subject and action as enums', () => {
    const fields = documented(LeavePolicyChangeResponse);
    expect(Object.keys(fields).sort()).toEqual(
      [
        'action',
        'changedBy',
        'createdAt',
        'details',
        'id',
        'label',
        'subject',
      ].sort(),
    );
    expect(fields.subject).toMatchObject({
      enum: ['LEAVE_TYPE', 'HOLIDAY', 'WEEKLY_OFF'],
    });
    expect(fields.action).toMatchObject({
      enum: ['CREATED', 'UPDATED', 'DELETED'],
    });
    expect(fields.details).toMatchObject({ type: String, isArray: true });
  });

  it('documents the change page like every other page', () => {
    expect(Object.keys(documented(LeavePolicyChangePage)).sort()).toEqual([
      'items',
      'page',
      'pageSize',
      'total',
    ]);
  });

  it('documents the carried part of a balance next to the allowance', () => {
    const fields = documented(LeaveBalanceResponse);
    expect(Object.keys(fields)).toEqual(
      expect.arrayContaining(['allowanceDays', 'carriedDays', 'usedDays']),
    );
    expect(fields.allowanceDays).toMatchObject({ nullable: true });
  });
});
