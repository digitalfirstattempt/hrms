import { OmitType } from '@nestjs/swagger';
import { ListReconciliationQuery } from './list-reconciliation.query.js';

/** The reconciliation's filters without a page: the file holds every match (T-1024, D-417). */
export class ExportReconciliationQuery extends OmitType(
  ListReconciliationQuery,
  ['page', 'pageSize'] as const,
) {}
