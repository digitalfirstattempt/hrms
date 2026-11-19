import { ApiProperty } from '@nestjs/swagger';

/** One recruiter's all-time conversion on the live submissions the caller may see (T-2152, Excel ORG-007). */
export class RecruiterConversionRow {
  @ApiProperty({ format: 'uuid' })
  recruiterId: string;

  @ApiProperty()
  name: string;

  /** Live submissions the recruiter works (`submissions.ownerId`). */
  @ApiProperty()
  submitted: number;

  /** Of those, the ones that reached Interview scheduled or later (stage now or in the stage log). */
  @ApiProperty()
  shortlisted: number;

  /** Of those, the ones that reached Selected or Joined. */
  @ApiProperty()
  selected: number;

  /** Of those, the ones at Joined now. */
  @ApiProperty()
  joined: number;
}

/**
 * `GET /dashboard/recruiter-conversion`: recruiter-wise submitted, shortlisted, selected and joined for the Owner and a
 * Manager (T-2152, Excel ORG-007). Names and counts only.
 */
export class RecruiterConversionResponse {
  @ApiProperty({ type: [RecruiterConversionRow] })
  items: RecruiterConversionRow[];

  /** True when more recruiters than `RECRUITER_CONVERSION_MAX` are in scope, so the list is cut. */
  @ApiProperty()
  truncated: boolean;
}
