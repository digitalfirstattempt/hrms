import { OmitType } from '@nestjs/swagger';
import { ListAuditQuery } from './list-audit.query.js';

/** `GET /audit-events/export` (T-2154, D-22154a): the Audit Center's filters without a page; the file holds every match. */
export class ExportAuditQuery extends OmitType(ListAuditQuery, [
  'page',
  'pageSize',
] as const) {}
