import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

/** The signed-in person's own notification preferences (T-2433, D-22433). Only the bell sound is personal. */
export class NotificationPreferencesResponse {
  @ApiProperty({
    description:
      'True when this person muted the new-notification sound. The default is false (sound on).',
  })
  soundMuted: boolean;
}

/** Body of `PUT /notifications/preferences`. Unknown fields are refused by the global validation pipe. */
export class UpdateNotificationPreferencesDto {
  @ApiProperty({ description: 'True to mute the new-notification sound.' })
  @IsBoolean({ message: 'Sound muted must be true or false.' })
  soundMuted: boolean;
}
