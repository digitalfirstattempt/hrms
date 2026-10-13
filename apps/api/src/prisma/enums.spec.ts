import {
  CLIENT_FEE_MODELS,
  CLIENT_STATUSES,
  EMPLOYEE_TYPES,
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  INTERVIEW_STATUSES,
  INVOICE_STATUSES,
  LEAD_SOURCES,
  LEAVE_STATUSES,
  NOTIFICATION_KINDS,
  PAYMENT_FREQUENCIES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
  ROLES,
  STAGES,
  TASK_KINDS,
  TASK_STATUSES,
} from '@fa/shared';
import {
  ClientFeeModel,
  ClientStatus,
  EmployeeType,
  ExpenseCategory,
  ExpenseStatus,
  InterviewStatus,
  InvoiceStatus,
  LeadSource,
  LeaveStatus,
  NotificationKind,
  PaymentFrequency,
  RequirementPriority,
  RequirementStatus,
  Role,
  Stage,
  TaskKind,
  TaskStatus,
} from '../generated/prisma/client.js';

// Prisma enums must match the @fa/shared lists exactly, in the same order.
describe('Prisma enums match @fa/shared', () => {
  it.each([
    ['Role', Role, ROLES],
    ['Stage', Stage, STAGES],
    ['ClientStatus', ClientStatus, CLIENT_STATUSES],
    ['ClientFeeModel', ClientFeeModel, CLIENT_FEE_MODELS],
    ['RequirementStatus', RequirementStatus, REQUIREMENT_STATUSES],
    ['RequirementPriority', RequirementPriority, REQUIREMENT_PRIORITIES],
    ['InterviewStatus', InterviewStatus, INTERVIEW_STATUSES],
    ['InvoiceStatus', InvoiceStatus, INVOICE_STATUSES],
    ['EmployeeType', EmployeeType, EMPLOYEE_TYPES],
    ['PaymentFrequency', PaymentFrequency, PAYMENT_FREQUENCIES],
    ['ExpenseStatus', ExpenseStatus, EXPENSE_STATUSES],
    ['ExpenseCategory', ExpenseCategory, EXPENSE_CATEGORIES],
    ['TaskKind', TaskKind, TASK_KINDS],
    ['TaskStatus', TaskStatus, TASK_STATUSES],
    ['NotificationKind', NotificationKind, NOTIFICATION_KINDS],
    ['LeadSource', LeadSource, LEAD_SOURCES],
    ['LeaveStatus', LeaveStatus, LEAVE_STATUSES],
  ])('%s', (_name, prismaEnum, sharedList) => {
    expect(Object.values(prismaEnum)).toEqual([...sharedList]);
  });
});
