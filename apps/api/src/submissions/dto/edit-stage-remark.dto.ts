import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** `PATCH /submissions/:id/stage-changes/:changeId`: the new text of a stage-log remark and why it changes (T-1640). */
export class EditStageRemarkDto {
  /** The new remark; empty or null clears it. */
  @ApiProperty({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the remark to 500 characters.' })
  note: string | null;

  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why the remark is being changed.' })
  @MaxLength(500, { message: 'Keep the reason to 500 characters.' })
  reason: string;
}
