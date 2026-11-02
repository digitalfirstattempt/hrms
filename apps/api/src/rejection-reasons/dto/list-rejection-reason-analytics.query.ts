import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

/** `GET /rejection-reasons/analytics`: optionally only the candidates of one vendor. */
export class RejectionReasonAnalyticsQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid vendor.' })
  vendorId?: string;
}
