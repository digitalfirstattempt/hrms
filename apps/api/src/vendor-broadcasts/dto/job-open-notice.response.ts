import { ApiProperty } from '@nestjs/swagger';
import type { Page } from '@fa/shared';

/** "A job is now open to you" (T-1111, D-925): the job's current title and the day it opened to this vendor. */
export class PortalJobOpenNotice {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  requirementId: string;

  @ApiProperty()
  jobTitle: string;

  @ApiProperty({ format: 'date-time' })
  openedAt: Date;
}

/** Unseen notices only; a seen one is gone from the list. */
export class PortalJobOpenNoticePage implements Page<PortalJobOpenNotice> {
  @ApiProperty({ type: [PortalJobOpenNotice] })
  items: PortalJobOpenNotice[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
