import { STAGE_REQUEST_NOTE_MAX } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /stage-change-requests/:id/approve` and `/cancel`. The note is optional. */
export class StageRequestNoteDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: STAGE_REQUEST_NOTE_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(STAGE_REQUEST_NOTE_MAX)
  note?: string | null;
}

/** `POST /stage-change-requests/:id/reject`. The Recruiter needs to know why, so the reason is required. */
export class RejectStageRequestDto {
  @ApiProperty({ example: 'The client has not confirmed the offer yet.' })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for rejecting.' })
  @IsNotEmpty({ message: 'Give a reason for rejecting.' })
  @MaxLength(STAGE_REQUEST_NOTE_MAX)
  note: string;
}
