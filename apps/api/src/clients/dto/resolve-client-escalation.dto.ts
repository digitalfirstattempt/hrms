import { CLIENT_ESCALATION_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class ResolveClientEscalationDto {
  @ApiProperty({
    example: 'Called the client; replacements start on Monday.',
    maxLength: CLIENT_ESCALATION_NOTE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say how it was resolved.' })
  @MaxLength(CLIENT_ESCALATION_NOTE_MAX)
  note: string;
}
