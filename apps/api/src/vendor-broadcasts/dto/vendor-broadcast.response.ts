import {
  VENDOR_BROADCAST_DELIVERIES,
  VENDOR_BROADCAST_KINDS,
  type Page,
  type VendorBroadcastDelivery,
  type VendorBroadcastKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One broadcast as staff see it, with how many vendors it reached and how many have opened it (T-890, D-301). */
export class VendorBroadcastSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  requirementId: string;

  /** The job's title when it was sent. */
  @ApiProperty()
  jobTitle: string;

  @ApiProperty({ enum: VENDOR_BROADCAST_KINDS })
  kind: VendorBroadcastKind;

  @ApiProperty({ type: String, nullable: true })
  message: string | null;

  @ApiProperty()
  sentByName: string;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: 'integer' })
  recipientCount: number;

  @ApiProperty({ type: 'integer' })
  seenCount: number;
}

export class VendorBroadcastPage implements Page<VendorBroadcastSummary> {
  @ApiProperty({ type: [VendorBroadcastSummary] })
  items: VendorBroadcastSummary[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One vendor's copy: the vendor's name and code, never its terms or contacts. */
export class VendorBroadcastRecipient {
  @ApiProperty({ format: 'uuid' })
  vendorId: string;

  /** Human code; show it as `VEN-0001`. */
  @ApiProperty({ type: 'integer' })
  vendorCode: number;

  @ApiProperty()
  vendorName: string;

  @ApiProperty({ enum: VENDOR_BROADCAST_DELIVERIES })
  delivery: VendorBroadcastDelivery;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  seenAt: Date | null;
}

export class VendorBroadcastRecipientPage implements Page<VendorBroadcastRecipient> {
  @ApiProperty({ type: [VendorBroadcastRecipient] })
  items: VendorBroadcastRecipient[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A broadcast as the signed-in vendor sees it: no staff name, no other vendor, no client. */
export class PortalBroadcast {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_BROADCAST_KINDS })
  kind: VendorBroadcastKind;

  @ApiProperty()
  jobTitle: string;

  @ApiProperty({ type: String, nullable: true })
  message: string | null;

  @ApiProperty({ format: 'date-time' })
  sentAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  seenAt: Date | null;

  /** The job's id while it is still open and shared with this vendor, else null (a closed job has no page to open). */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  requirementId: string | null;
}

export class PortalBroadcastPage implements Page<PortalBroadcast> {
  @ApiProperty({ type: [PortalBroadcast] })
  items: PortalBroadcast[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** How many of this vendor's broadcasts are not opened yet, whatever the filter and page. */
  @ApiProperty({ type: 'integer' })
  unread: number;
}
