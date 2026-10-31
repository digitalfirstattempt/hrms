import { CLIENT_ESCALATION_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class RaiseClientEscalationDto {
  @ApiProperty({
    example:
      'Client reports two joiners did not report today and wants a call.',
    maxLength: CLIENT_ESCALATION_NOTE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say what needs attention.' })
  @MaxLength(CLIENT_ESCALATION_NOTE_MAX)
  note: string;
}
