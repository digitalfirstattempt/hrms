import { ApiProperty } from '@nestjs/swagger';
import { IDENTITY_SECRET_FIELDS, type IdentitySecretField } from '@fa/shared';
import { IsIn } from 'class-validator';

/** `POST /employees/:id/identity/reveal` (T-407, D-096): which one secret value to show. */
export class RevealIdentityDto {
  @ApiProperty({ enum: IDENTITY_SECRET_FIELDS })
  @IsIn(IDENTITY_SECRET_FIELDS, {
    message: 'Choose Aadhaar, PAN, bank account, UAN or ESIC number.',
  })
  field: IdentitySecretField;
}
