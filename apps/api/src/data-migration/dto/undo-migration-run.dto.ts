import { DATA_MIGRATION_UNDO_REASON_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class UndoMigrationRunDto {
  @ApiProperty({
    example: 'Wrong export: the file was from the old test system.',
    maxLength: DATA_MIGRATION_UNDO_REASON_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for the undo.' })
  @MaxLength(DATA_MIGRATION_UNDO_REASON_MAX, {
    message: `A reason can be at most ${DATA_MIGRATION_UNDO_REASON_MAX} characters.`,
  })
  reason: string;
}
