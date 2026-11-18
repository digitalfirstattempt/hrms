import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ReplacementPerson } from './replacement-case.response.js';

export class ReplacementReminderEmailResponse {
  @ApiProperty({
    description: 'Addresses the email went to, CC included.',
    example: 3,
  })
  recipients: number;
}

/** One manual reminder email attempt of a case (T-1804, D-1743): accepted by the relay or refused by it. */
export class ReplacementReminderAttempt {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty({ type: ReplacementPerson })
  by: ReplacementPerson;

  /** Addresses it went to, comma separated, as they were then. */
  @ApiProperty()
  to: string;

  /** Addresses copied, comma separated; empty when none. */
  @ApiProperty()
  cc: string;

  @ApiProperty({ enum: ['SENT', 'FAILED'] })
  status: 'SENT' | 'FAILED';

  /** Why a FAILED attempt failed; null when sent. */
  @ApiProperty({ type: String, nullable: true })
  error: string | null;
}

export class ReplacementReminderAttemptPage implements Page<ReplacementReminderAttempt> {
  @ApiProperty({ type: [ReplacementReminderAttempt] })
  items: ReplacementReminderAttempt[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
