import {
  NOTIFICATION_EVENT_CC_MAX,
  NOTIFICATION_EVENT_RECIPIENTS_MAX,
  NOTIFICATION_KINDS,
  NOTIFICATION_REMINDER_MAX_HOURS,
  NOTIFICATION_REMINDER_MIN_HOURS,
  ROLES,
  type NotificationKind,
  type Role,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { normalizeEmail } from '../../auth/email.js';

const toEmails = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value)
    ? value.map((v) => (typeof v === 'string' ? normalizeEmail(v) : v))
    : value;

/** The body of `PUT /notification-events/:kind` (T-2148, D-2148): the whole rule for one kind. */
export class SetNotificationEventDto {
  @ApiProperty({
    description: 'false = no bell notice. A required kind stays on.',
  })
  @IsBoolean({ message: 'Say whether the in-app notice is on or off.' })
  inApp: boolean;

  @ApiProperty({ description: 'true = every recipient is also emailed.' })
  @IsBoolean({ message: 'Say whether the email is on or off.' })
  email: boolean;

  @ApiProperty({ enum: ROLES, isArray: true })
  @IsArray({ message: 'Choose the roles that also get it.' })
  @ArrayUnique({ message: 'Choose each role only once.' })
  @IsIn(ROLES, { each: true, message: 'Choose valid roles.' })
  recipientRoles: Role[];

  @ApiProperty({
    type: [String],
    format: 'uuid',
    maxItems: NOTIFICATION_EVENT_RECIPIENTS_MAX,
  })
  @IsArray({ message: 'Choose the people who also get it.' })
  @ArrayMaxSize(NOTIFICATION_EVENT_RECIPIENTS_MAX, {
    message: `Choose at most ${NOTIFICATION_EVENT_RECIPIENTS_MAX} people.`,
  })
  @ArrayUnique({ message: 'Choose each person only once.' })
  @IsUUID('all', { each: true, message: 'Choose valid people.' })
  recipientUserIds: string[];

  @ApiProperty({ type: [String], maxItems: NOTIFICATION_EVENT_CC_MAX })
  @Transform(toEmails)
  @IsArray({ message: 'Enter the addresses to copy.' })
  @ArrayMaxSize(NOTIFICATION_EVENT_CC_MAX, {
    message: `Copy at most ${NOTIFICATION_EVENT_CC_MAX} addresses.`,
  })
  @ArrayUnique({ message: 'Enter each address only once.' })
  @IsEmail({}, { each: true, message: 'Enter valid email addresses to copy.' })
  ccEmails: string[];

  @ApiProperty({
    type: Number,
    nullable: true,
    minimum: NOTIFICATION_REMINDER_MIN_HOURS,
    maximum: NOTIFICATION_REMINDER_MAX_HOURS,
    description:
      'Hours before an unread notice is emailed again; null = no reminder.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the reminder as whole hours.' })
  @Min(NOTIFICATION_REMINDER_MIN_HOURS, {
    message: `Remind after at least ${NOTIFICATION_REMINDER_MIN_HOURS} hour.`,
  })
  @Max(NOTIFICATION_REMINDER_MAX_HOURS, {
    message: `Remind within ${NOTIFICATION_REMINDER_MAX_HOURS} hours (7 days).`,
  })
  reminderAfterHours: number | null;
}

/** A person named as an extra recipient. */
export class NotificationEventRecipient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

/** One kind and how the agency delivers it. */
export class NotificationEventResponse {
  @ApiProperty({ enum: NOTIFICATION_KINDS })
  kind: NotificationKind;

  @ApiProperty()
  label: string;

  @ApiProperty({
    description: 'A required kind cannot lose its in-app notice.',
  })
  required: boolean;

  @ApiProperty({
    description:
      'false = the platform switched this kind off for every agency.',
  })
  platformEnabled: boolean;

  @ApiProperty()
  inApp: boolean;

  @ApiProperty()
  email: boolean;

  @ApiProperty({ enum: ROLES, isArray: true })
  recipientRoles: Role[];

  @ApiProperty({ type: [NotificationEventRecipient] })
  recipients: NotificationEventRecipient[];

  @ApiProperty({ type: [String] })
  ccEmails: string[];

  @ApiProperty({ type: Number, nullable: true })
  reminderAfterHours: number | null;
}

export class NotificationEventListResponse {
  @ApiProperty({ type: [NotificationEventResponse] })
  items: NotificationEventResponse[];

  @ApiProperty({
    description:
      'false = SMTP is not set up, so emails are skipped and logged.',
  })
  emailSetUp: boolean;
}
