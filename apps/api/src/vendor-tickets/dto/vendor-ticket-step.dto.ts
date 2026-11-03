import {
  VENDOR_TICKET_NOTE_MAX,
  VENDOR_TICKET_OUTCOMES,
  type VendorTicketOutcome,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** Taking a ticket into review (T-884, D-219). The note is optional and the vendor sees it. */
export class ReviewVendorTicketDto {
  @ApiPropertyOptional({
    type: String,
    maxLength: VENDOR_TICKET_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(VENDOR_TICKET_NOTE_MAX)
  note?: string | null;
}

/** Ending a ticket: the outcome and the note the vendor reads. */
export class ResolveVendorTicketDto {
  @ApiProperty({ enum: VENDOR_TICKET_OUTCOMES })
  @IsIn(VENDOR_TICKET_OUTCOMES, { message: 'Choose resolved or rejected.' })
  outcome: VendorTicketOutcome;

  @ApiProperty({ maxLength: VENDOR_TICKET_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Tell the vendor how this ended.' })
  @MaxLength(VENDOR_TICKET_NOTE_MAX)
  note: string;
}
