import { OmitType } from '@nestjs/swagger';
import { ListPayrollFundingQuery } from './list-payroll-funding.query.js';

/** The screen's filters without a page: a download holds every match (T-1160, D-540). */
export class ExportPayrollFundingQuery extends OmitType(
  ListPayrollFundingQuery,
  ['page', 'pageSize'] as const,
) {}
