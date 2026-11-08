import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { MAX_INVOICE_LINES, MAX_STAFFING_ADJUSTMENTS } from '@fa/shared';
import { StaffingAdjustmentDto } from '../../invoices/dto/staffing-invoice.dto.js';
import { CreateInvoiceDraftDto } from './create-invoice-draft.dto.js';

/**
 * `PATCH /invoice-drafts/:id` while it is DRAFT or REJECTED. The client never changes; a field left out stays.
 * `adjustments` and `extraIds` belong to a staffing draft (T-1070, D-1134) and are 400 on a placement draft, as the
 * candidate lists are on a staffing one.
 */
export class UpdateInvoiceDraftDto extends PartialType(
  OmitType(CreateInvoiceDraftDto, ['clientId'] as const),
  { skipNullProperties: false },
) {
  @ApiPropertyOptional({
    type: [StaffingAdjustmentDto],
    maxItems: MAX_STAFFING_ADJUSTMENTS,
    description: 'A staffing draft only: replaces its signed adjustments.',
  })
  @IsOptional()
  @IsArray({ message: 'Adjustments must be a list.' })
  @ArrayMaxSize(MAX_STAFFING_ADJUSTMENTS, {
    message: `Add at most ${MAX_STAFFING_ADJUSTMENTS} adjustments.`,
  })
  @ValidateNested({ each: true })
  @Type(() => StaffingAdjustmentDto)
  adjustments?: StaffingAdjustmentDto[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: MAX_INVOICE_LINES,
    description: 'A staffing draft only: replaces the amounts to bill.',
  })
  @IsOptional()
  @IsArray({ message: 'Extras must be a list.' })
  @ArrayMaxSize(MAX_INVOICE_LINES, { message: 'Too many amounts.' })
  @ArrayUnique({ message: 'An amount is listed twice.' })
  @IsUUID('all', { each: true, message: 'Choose valid amounts.' })
  extraIds?: string[];
}
