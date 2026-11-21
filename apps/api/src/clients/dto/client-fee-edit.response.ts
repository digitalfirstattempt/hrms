import {
  CLIENT_FEE_CTC_BASES,
  CLIENT_SOURCING_FEE_BASES,
  type ClientFeeCtcBasis,
  type ClientSourcingFeeBasis,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** One edit of a client's sourcing fee or fee basis, with before and after (T-1721, D-1721). */
export class ClientFeeEditResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: Number, nullable: true })
  fromSourcingFeePaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  toSourcingFeePaise: number | null;

  /** The percent sourcing fee before and after, in basis points (T-2053). */
  @ApiProperty({ type: Number, nullable: true })
  fromSourcingFeeBasisPoints: number | null;

  @ApiProperty({ type: Number, nullable: true })
  toSourcingFeeBasisPoints: number | null;

  @ApiProperty({ enum: CLIENT_FEE_CTC_BASES, nullable: true })
  fromFeeCtcBasis: ClientFeeCtcBasis | null;

  @ApiProperty({ enum: CLIENT_FEE_CTC_BASES, nullable: true })
  toFeeCtcBasis: ClientFeeCtcBasis | null;

  /** The sourcing fee's own basis before and after (T-2312); null = it followed the fee basis. */
  @ApiProperty({ enum: CLIENT_SOURCING_FEE_BASES, nullable: true })
  fromSourcingFeeCtcBasis: ClientSourcingFeeBasis | null;

  @ApiProperty({ enum: CLIENT_SOURCING_FEE_BASES, nullable: true })
  toSourcingFeeCtcBasis: ClientSourcingFeeBasis | null;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ClientFeeEditPage implements Page<ClientFeeEditResponse> {
  @ApiProperty({ type: [ClientFeeEditResponse] })
  items: ClientFeeEditResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
