import { ApiProperty } from '@nestjs/swagger';
import { IDENTITY_SECRET_FIELDS, type IdentitySecretField } from '@fa/shared';

/**
 * An employee's identity and bank details, masked (T-407, D-096). The five secret values carry
 * their last four characters only (`XXXX XXXX 1234`, `XXXXXX234F`, `XXXXXX7890`, `XXXXXXXX9012`); `null` means not
 * added. The full value is only ever in `RevealedIdentityResponse`.
 */
export class EmployeeIdentityResponse {
  /** Optional: many people have none on file. */
  @ApiProperty({ type: String, nullable: true })
  aadhaar: string | null;

  @ApiProperty({ type: String, nullable: true })
  pan: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankAccount: string | null;

  @ApiProperty({ type: String, nullable: true })
  uan: string | null;

  @ApiProperty({ type: String, nullable: true })
  esicNumber: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankName: string | null;

  @ApiProperty({ type: String, nullable: true })
  ifsc: string | null;

  @ApiProperty({ type: String, nullable: true })
  accountHolderName: string | null;

  /** When it was last changed; null when nothing is stored yet. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;
}

/** One revealed value. Sent with `Cache-Control: no-store`; the reveal is logged. */
export class RevealedIdentityResponse {
  @ApiProperty({ enum: IDENTITY_SECRET_FIELDS })
  field: IdentitySecretField;

  @ApiProperty()
  value: string;
}
