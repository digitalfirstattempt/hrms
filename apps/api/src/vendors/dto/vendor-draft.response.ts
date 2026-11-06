import {
  VENDOR_DRAFT_STATES,
  type Page,
  type VendorDraftState,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import { VendorDraftData } from './vendor-draft.dto.js';

/** A saved add-vendor draft. The link token is never here: it is shown once by `VendorDraftLinkResponse`. */
export class VendorDraftResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_DRAFT_STATES })
  state: VendorDraftState;

  /** The wizard step the draft was saved on, 0-based. */
  @ApiProperty()
  step: number;

  /** What was typed. Empty once the draft is submitted or discarded. */
  @ApiProperty({ type: VendorDraftData })
  data: VendorDraftData;

  /** Who started it; the Owner sees every draft, a Manager their own. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  /** True while a resume link is live. */
  @ApiProperty()
  hasLink: boolean;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  linkExpiresAt: string | null;

  /** When the draft stops being resumable unless it is saved again. */
  @ApiProperty({ format: 'date-time' })
  expiresAt: string;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'uuid',
    description: 'The vendor it became.',
  })
  vendorId: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;
}

export class VendorDraftPage implements Page<VendorDraftResponse> {
  @ApiProperty({ type: [VendorDraftResponse] })
  items: VendorDraftResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A new resume link. `token` is shown once; only its hash is kept. */
export class VendorDraftLinkResponse {
  @ApiProperty({ type: VendorDraftResponse })
  draft: VendorDraftResponse;

  @ApiProperty({
    description:
      'The random token for the link. Put it in the link and nowhere else.',
  })
  token: string;
}
