import { MAX_RECEIPT_ALLOCATIONS } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { AllocationItemDto } from './allocation-item.dto.js';

/** `POST /receipts/:id/allocate` (T-859, D-243): allocate part of the unallocated balance to invoices of the receipt's client. */
export class AllocateReceiptDto {
  @ApiProperty({
    type: [AllocationItemDto],
    minItems: 1,
    maxItems: MAX_RECEIPT_ALLOCATIONS,
  })
  @IsArray({ message: 'Choose at least one invoice.' })
  @ArrayMinSize(1, { message: 'Choose at least one invoice.' })
  @ArrayMaxSize(MAX_RECEIPT_ALLOCATIONS, {
    message: `Allocate to at most ${MAX_RECEIPT_ALLOCATIONS} invoices at a time.`,
  })
  @ValidateNested({ each: true })
  @Type(() => AllocationItemDto)
  allocations: AllocationItemDto[];
}
