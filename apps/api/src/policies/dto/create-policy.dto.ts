import { POLICY_BODY_MAX, POLICY_TITLE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

/** Text only (D-107): a policy has a title and a body, never a file. */
export class CreatePolicyDto {
  @ApiProperty({ example: 'Leave policy', maxLength: POLICY_TITLE_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a title.' })
  @MaxLength(POLICY_TITLE_MAX, {
    message: `Keep the title to ${POLICY_TITLE_MAX} characters or fewer.`,
  })
  title: string;

  @ApiProperty({ maxLength: POLICY_BODY_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write the policy.' })
  @MaxLength(POLICY_BODY_MAX, {
    message: `Keep the policy to ${POLICY_BODY_MAX} characters or fewer.`,
  })
  body: string;
}
