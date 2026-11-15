import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';
import { CreateClientDto } from './create-client.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged.
 * `skipNullProperties: false` makes `null` fail on required columns (name, manager, status, fee
 * model); the nullable ones accept `null` to clear. Only the Owner may change `managerId`.
 */
export class UpdateClientDto extends PartialType(CreateClientDto, {
  skipNullProperties: false,
}) {
  /** Why the sourcing fee or fee basis changed; kept on the fee edit row (T-1721). Ignored when neither changes. */
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  feeChangeReason?: string | null;
}
