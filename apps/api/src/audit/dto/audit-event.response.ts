import { AUDIT_AREAS, type AuditArea, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

export class AuditEventResponse {
  @ApiProperty({ description: 'Source and record id, stable for the row.' })
  id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty({ enum: AUDIT_AREAS })
  area: AuditArea;

  @ApiProperty()
  action: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Whose record it touched: a name or a candidate code.',
  })
  subject: string | null;

  @ApiProperty({ type: String, nullable: true })
  detail: string | null;

  @ApiProperty({
    type: PersonSummary,
    nullable: true,
    description: 'Null for a failed sign-in by an unknown email.',
  })
  actor: PersonSummary | null;
}

export class AuditEventPage implements Page<AuditEventResponse> {
  @ApiProperty({ type: [AuditEventResponse] })
  items: AuditEventResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: String, format: 'date', description: 'First day read.' })
  from: string;

  @ApiProperty({ type: String, format: 'date', description: 'Last day read.' })
  to: string;
}
