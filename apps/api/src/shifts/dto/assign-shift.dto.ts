import { SHIFT_ASSIGN_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsUUID,
} from 'class-validator';

/** `POST /shifts/:id/assign` (T-422, D-082). */
export class AssignShiftDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: SHIFT_ASSIGN_MAX,
  })
  @ArrayMinSize(1, { message: 'Choose at least one person.' })
  @ArrayMaxSize(SHIFT_ASSIGN_MAX, {
    message: `Choose at most ${SHIFT_ASSIGN_MAX} people at a time.`,
  })
  @ArrayUnique({ message: 'Each person can be chosen once.' })
  @IsUUID('all', { each: true, message: 'Choose people from the list.' })
  userIds: string[];
}
