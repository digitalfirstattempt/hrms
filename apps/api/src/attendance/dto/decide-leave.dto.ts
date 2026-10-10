import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/** `POST /leaves/:id/approve` and `/cancel`. The note is optional. */
export class LeaveNoteDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

/** `POST /leaves/:id/reject`. The person needs to know why, so the reason is required. */
export class RejectLeaveDto {
  @ApiProperty({ example: 'Two people on the team are already off that week.' })
  @Transform(trimOrNull)
  @IsString({ message: 'Give a reason for rejecting.' })
  @IsNotEmpty({ message: 'Give a reason for rejecting.' })
  @MaxLength(500)
  note: string;
}
