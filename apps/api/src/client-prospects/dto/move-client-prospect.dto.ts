import {
  CLIENT_PROSPECT_STAGES,
  CLIENT_PROSPECT_TEXT_MAX,
  type ClientProspectStage,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** Moves a prospect to a stage (T-1641, D-1641). A move to Lost needs a reason; the reason is ignored elsewhere. */
export class MoveClientProspectDto {
  @ApiProperty({ enum: CLIENT_PROSPECT_STAGES })
  @IsIn(CLIENT_PROSPECT_STAGES, { message: 'Choose a stage.' })
  stage: ClientProspectStage;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CLIENT_PROSPECT_TEXT_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CLIENT_PROSPECT_TEXT_MAX)
  lostReason?: string | null;
}
