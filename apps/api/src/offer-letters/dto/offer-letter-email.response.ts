import {
  OFFER_LETTER_EMAIL_STATUSES,
  type OfferLetterEmailStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One attempt to mail an offer letter version, and the body of `POST /offer-letters/:id/email`. */
export class OfferLetterEmailResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  offerLetterId: string;

  /** Which version of the letter was sent. */
  @ApiProperty()
  version: number;

  /** The address the mail went to. */
  @ApiProperty()
  toEmail: string;

  @ApiProperty()
  subject: string;

  /** `SENT` = the mail relay accepted it; it does not say the candidate received it. */
  @ApiProperty({ enum: OFFER_LETTER_EMAIL_STATUSES })
  status: OfferLetterEmailStatus;

  /** Why a failed attempt failed; null when it was sent. */
  @ApiProperty({ type: String, nullable: true })
  error: string | null;

  @ApiProperty({ type: PersonSummary })
  sentBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class OfferLetterEmailPage implements Page<OfferLetterEmailResponse> {
  @ApiProperty({ type: [OfferLetterEmailResponse] })
  items: OfferLetterEmailResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
