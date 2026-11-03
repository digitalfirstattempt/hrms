import { ELIGIBILITY_CODES, type EligibilityCode } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One condition a candidate fails. */
export class EligibilityFailureResponse {
  @ApiProperty({ enum: ELIGIBILITY_CODES, enumName: 'EligibilityCode' })
  code: EligibilityCode;

  /** HARD always blocks; SOFT blocks until the Owner overrides it with a reason (D-241). */
  @ApiProperty({ enum: ['HARD', 'SOFT'] })
  severity: 'HARD' | 'SOFT';

  /** Plain language, names the candidate. */
  @ApiProperty()
  message: string;
}

/** The checks of one chosen candidate; `failures` is empty when every check passes. */
export class EligibilityItemResponse {
  @ApiProperty({ format: 'uuid' })
  submissionId: string;

  @ApiProperty()
  candidateName: string;

  @ApiProperty({ type: [EligibilityFailureResponse] })
  failures: EligibilityFailureResponse[];
}

/** `POST /invoices/eligibility` (T-855, F-122): what would stop these candidates being billed now. */
export class InvoiceEligibilityResponse {
  @ApiProperty({ type: [EligibilityItemResponse] })
  items: EligibilityItemResponse[];

  /** A hard failure: the invoice cannot be raised, whoever asks. */
  @ApiProperty()
  blocked: boolean;

  /** Only soft failures: the invoice is refused unless the Owner gives an override reason. */
  @ApiProperty()
  needsOverride: boolean;

  /** The caller may override soft failures (the Owner). */
  @ApiProperty()
  canOverride: boolean;
}
