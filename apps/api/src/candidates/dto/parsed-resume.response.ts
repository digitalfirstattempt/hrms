import { CANDIDATE_GENDERS, type CandidateGender } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/**
 * Fields read from an uploaded resume (T-1647, FLOW-026). Guesses for the recruiter to check: a field we are not sure
 * of is null. Nothing is stored; the file is attached to the candidate separately.
 */
export class ParsedResumeResponse {
  /** False when no text could be read (a scanned image, a legacy .doc or a damaged file). */
  @ApiProperty()
  textFound: boolean;

  @ApiProperty({ type: String, nullable: true })
  name: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone: string | null;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  dateOfBirth: string | null;

  @ApiProperty({ enum: CANDIDATE_GENDERS, nullable: true })
  gender: CandidateGender | null;

  /** Comma-separated items from the resume's skills section (T-1713). */
  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  /** The highest qualification named, such as `B.Com` or `MBA` (T-1713). */
  @ApiProperty({ type: String, nullable: true })
  education: string | null;

  /** Total work experience in whole months, from a line that names experience (T-2354). */
  @ApiProperty({ type: Number, nullable: true })
  experienceMonths: number | null;
}
