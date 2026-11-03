import { ApiProperty } from '@nestjs/swagger';
import { IsDefined } from 'class-validator';

/**
 * `PUT /retention/policies/:dataClass`. The valid range depends on the class, so the DTO only requires a value;
 * `RetentionService.setPolicy` checks it with `retentionDaysError` and answers 400 with a sentence.
 */
export class UpdateRetentionPolicyDto {
  @ApiProperty({
    type: 'number',
    description:
      'Days to keep rows of this class, a whole number within the class’s range.',
  })
  @IsDefined({ message: 'Choose how many days to keep.' })
  days: unknown;
}
