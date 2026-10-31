import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';
import { CreatePolicyDto } from './create-policy.dto.js';

/** A revision sends the whole policy, plus the version it was edited from. */
export class RevisePolicyDto extends CreatePolicyDto {
  @ApiProperty({
    minimum: 1,
    description:
      'The version this edit started from. A newer version published in between is a 409.',
  })
  @IsInt({ message: 'Send the version you are revising.' })
  @Min(1, { message: 'Send the version you are revising.' })
  version: number;
}
