import { ApiProperty } from '@nestjs/swagger';
import {
  CandidateOwnerSummary,
  CandidateVendorSeat,
  CandidateVendorSummary,
} from '../../candidates/dto/candidate.response.js';

/**
 * The candidate's details the client form is filled from (T-2564, D-22564), read only, with the same names as in
 * `CandidateResponse`; null where the candidate has none yet. For whoever may fill the form.
 */
export class ClientFormBasicsResponse {
  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  /** The qualification. */
  @ApiProperty({ type: String, nullable: true })
  education: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  dateOfBirth: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  /** Whole months; 0 for a fresher. */
  @ApiProperty({ type: Number, nullable: true })
  experienceMonths: number | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  /** The industry. */
  @ApiProperty({ type: String, nullable: true })
  sector: string | null;

  /** Per year, in paise. */
  @ApiProperty({ type: Number, nullable: true })
  currentCtcPaise: number | null;

  /** Per year, in paise. */
  @ApiProperty({ type: Number, nullable: true })
  expectedCtcPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  noticePeriodDays: number | null;

  @ApiProperty({ type: CandidateOwnerSummary })
  owner: CandidateOwnerSummary;

  /** The vendor who sent the candidate; null for a staff candidate. */
  @ApiProperty({ type: CandidateVendorSummary, nullable: true })
  vendor: CandidateVendorSummary | null;

  /** The vendor's recruiter seat, for the Owner and Managers only (D-432); null for every other role. */
  @ApiProperty({ type: CandidateVendorSeat, nullable: true })
  vendorSeat: CandidateVendorSeat | null;
}
