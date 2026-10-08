import {
  CLIENT_FEE_MODELS,
  CLIENT_STATUSES,
  INTERVIEW_STATUSES,
  REQUIREMENT_STATUSES,
  ROLES,
  STAGES,
} from '@fa/shared';
import {
  ClientFeeModel,
  ClientStatus,
  InterviewStatus,
  RequirementStatus,
  Role,
  Stage,
} from '../generated/prisma/client.js';

// Prisma enums must match the @fa/shared lists exactly, in the same order.
describe('Prisma enums match @fa/shared', () => {
  it.each([
    ['Role', Role, ROLES],
    ['Stage', Stage, STAGES],
    ['ClientStatus', ClientStatus, CLIENT_STATUSES],
    ['ClientFeeModel', ClientFeeModel, CLIENT_FEE_MODELS],
    ['RequirementStatus', RequirementStatus, REQUIREMENT_STATUSES],
    ['InterviewStatus', InterviewStatus, INTERVIEW_STATUSES],
  ])('%s', (_name, prismaEnum, sharedList) => {
    expect(Object.values(prismaEnum)).toEqual([...sharedList]);
  });
});
