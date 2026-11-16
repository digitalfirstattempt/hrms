import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `from` and `to` bound the invoice date, both inclusive (T-1913). */
export class ServiceTypeReportQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  to?: string;
}
