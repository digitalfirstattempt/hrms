import { SITE_NAME_MAX, MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The most invoices one bulk raise writes; each is its own transaction, so a request stays short. */
export const MAX_BULK_STAFFING_ITEMS = 100;

/** `GET /invoices/staffing/bulk` (T-1071): a page of payroll staffing clients, each previewed for the month. `q` matches the client's name. */
export class StaffingBulkQuery extends PaginationQuery {
  @ApiProperty({ example: '2026-10', description: 'The month, YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;
}

/** One invoice to raise: a client, and the site for a client billed one invoice per site. */
export class StaffingBulkItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a client.' })
  clientId: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: SITE_NAME_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(SITE_NAME_MAX)
  site?: string | null;
}

/** `POST /invoices/staffing/bulk` (T-1071, D-1124): raises each ticked invoice on its own, in order. */
export class StaffingBulkRaiseDto {
  @ApiProperty({
    example: '2026-10',
    description: 'The month to bill, YYYY-MM.',
  })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiProperty({
    type: [StaffingBulkItemDto],
    maxItems: MAX_BULK_STAFFING_ITEMS,
  })
  @IsArray({ message: 'Choose the invoices to raise.' })
  @ArrayMinSize(1, { message: 'Tick at least one invoice.' })
  @ArrayMaxSize(MAX_BULK_STAFFING_ITEMS, {
    message: `Raise at most ${MAX_BULK_STAFFING_ITEMS} invoices at a time.`,
  })
  @ValidateNested({ each: true })
  @Type(() => StaffingBulkItemDto)
  items: StaffingBulkItemDto[];

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    description: 'Leave out for today (India).',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(DATE, { message: 'Enter the invoice date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real invoice date.' })
  invoiceDate?: string | null;
}
