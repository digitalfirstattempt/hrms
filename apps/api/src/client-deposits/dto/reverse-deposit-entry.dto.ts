import { DEPOSIT_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

/** `POST /client-deposits/:id/entries/:entryId/reverse` (T-907, D-313): the reason is required and is kept on the reversal row. */
export class ReverseDepositEntryDto {
  @ApiProperty({ maxLength: DEPOSIT_NOTE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why this is reversed.' })
  @MaxLength(DEPOSIT_NOTE_MAX)
  reason: string;
}
