import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { NOTIFICATION_KINDS, type NotificationKind } from '@fa/shared';

/** The body of `PUT /platform/notification-events/:kind`. */
export class SetPlatformNotificationEventDto {
  @ApiProperty({ description: 'false stops this kind for every agency.' })
  @IsBoolean({ message: 'Say whether this notification is on or off.' })
  enabled: boolean;
}

/** One bell kind and whether the platform lets it be sent. */
export class PlatformNotificationEventResponse {
  @ApiProperty({ enum: NOTIFICATION_KINDS })
  kind: NotificationKind;

  @ApiProperty()
  label: string;

  @ApiProperty()
  enabled: boolean;

  @ApiProperty({ description: 'A required kind cannot be switched off.' })
  required: boolean;
}

export class PlatformNotificationEventListResponse {
  @ApiProperty({ type: [PlatformNotificationEventResponse] })
  items: PlatformNotificationEventResponse[];
}
