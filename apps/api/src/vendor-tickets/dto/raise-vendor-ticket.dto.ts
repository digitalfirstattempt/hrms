import {
  VENDOR_TICKET_DESCRIPTION_MAX,
  VENDOR_TICKET_KINDS,
  VENDOR_TICKET_SUBJECT_MAX,
  type VendorTicketKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { trim } from '../../common/text.js';

/**
 * A vendor raising a ticket (T-884, D-219). A SUBMISSION ticket names one of the vendor's candidates
 * and a PAYOUT ticket one of its payouts; the service checks the one named is the vendor's own.
 */
export class RaiseVendorTicketDto {
  @ApiProperty({ enum: VENDOR_TICKET_KINDS })
  @IsIn(VENDOR_TICKET_KINDS, { message: 'Choose submission or payout.' })
  kind: VendorTicketKind;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The candidate the ticket is about; required for a SUBMISSION ticket.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid candidate.' })
  candidateId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The payout the ticket is about; required for a PAYOUT ticket.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid payout.' })
  payoutId?: string;

  @ApiProperty({ maxLength: VENDOR_TICKET_SUBJECT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the ticket a short subject.' })
  @MaxLength(VENDOR_TICKET_SUBJECT_MAX)
  subject: string;

  @ApiProperty({ maxLength: VENDOR_TICKET_DESCRIPTION_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Describe what is wrong.' })
  @MaxLength(VENDOR_TICKET_DESCRIPTION_MAX)
  description: string;
}
