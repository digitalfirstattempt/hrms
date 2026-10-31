import { ApiProperty } from '@nestjs/swagger';
import { NOTIFICATION_KINDS, type NotificationKind } from '@fa/shared';
import { ArrayUnique, IsArray, IsIn } from 'class-validator';

/** The bell kinds the signed-in person has turned off (T-788, D-124). */
export class NotificationPreferences {
  @ApiProperty({ enum: NOTIFICATION_KINDS, isArray: true })
  muted: NotificationKind[];
}

/** Replaces the whole list of muted kinds. A required kind is refused by the service, with a sentence naming it. */
export class SetNotificationPreferencesDto {
  @ApiProperty({ enum: NOTIFICATION_KINDS, isArray: true })
  @IsArray({ message: 'Send the list of notification kinds to turn off.' })
  @IsIn(NOTIFICATION_KINDS, {
    each: true,
    message: 'Choose notification kinds from the list.',
  })
  @ArrayUnique({ message: 'List each notification kind once.' })
  muted: NotificationKind[];
}
