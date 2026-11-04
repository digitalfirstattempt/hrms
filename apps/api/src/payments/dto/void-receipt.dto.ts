import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /receipts/:id/void` (T-859, D-243). The receipt keeps why, so the reason is required. */
export class VoidReceiptDto {
  @ApiProperty({ example: 'Entered twice.', maxLength: 500 })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for voiding.' })
  @IsNotEmpty({ message: 'Give a reason for voiding.' })
  @MaxLength(500)
  reason: string;
}
