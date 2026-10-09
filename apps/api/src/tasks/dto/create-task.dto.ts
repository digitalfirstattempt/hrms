import { TASK_KINDS, type TaskKind } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/transforms.js';

/** `kind` and `assigneeId` may be left out, but not sent as `null` (`ValidateIf`). */
export class CreateTaskDto {
  /** Defaults to `TASK`. A follow-up needs a due date. */
  @ApiPropertyOptional({ enum: TASK_KINDS, default: 'TASK' })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(TASK_KINDS, { message: 'Choose a task or a follow-up.' })
  kind?: TaskKind;

  @ApiProperty({ example: 'Call Deepa about the interview' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter what needs to be done.' })
  @MaxLength(200, { message: 'Keep the title to 200 characters.' })
  title: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'Keep the notes to 2000 characters.' })
  notes?: string | null;

  /** Business date, `YYYY-MM-DD`. */
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2026-10-09',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the due date as YYYY-MM-DD.',
  })
  @IsISO8601(
    { strict: true },
    { message: 'Enter a real due date as YYYY-MM-DD.' },
  )
  dueDate?: string | null;

  /** Who does it: yourself (the default) or someone in your team. */
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID('all', { message: 'Choose who the task is for.' })
  assigneeId?: string;
}
