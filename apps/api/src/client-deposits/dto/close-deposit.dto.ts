import {
  DEPOSIT_NOTE_MAX,
  DEPOSIT_REMAINING_ACTIONS,
  type DepositRemainingAction,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `POST /client-deposits/:id/close` (T-907, D-313): settles the deposit. A balance left over is refunded or
 * forfeited by `remaining` in the same transaction; with no balance, `remaining` is ignored.
 */
export class CloseDepositDto {
  @ApiPropertyOptional({
    enum: DEPOSIT_REMAINING_ACTIONS,
    nullable: true,
    description: 'What to do with a balance that is left: REFUND or FORFEIT.',
  })
  @IsOptional()
  @IsIn(DEPOSIT_REMAINING_ACTIONS, { message: 'Choose refund or forfeit.' })
  remaining?: DepositRemainingAction | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: DEPOSIT_NOTE_MAX,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(DEPOSIT_NOTE_MAX)
  note?: string | null;
}
