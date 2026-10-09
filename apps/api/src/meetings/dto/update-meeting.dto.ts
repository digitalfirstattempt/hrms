import { PartialType } from '@nestjs/swagger';
import { CreateMeetingDto } from './create-meeting.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `null` clears `location`
 * and `notes` and fails on the others (`skipNullProperties: false`). `attendeeIds` replaces the
 * whole list; only people added by it are notified.
 */
export class UpdateMeetingDto extends PartialType(CreateMeetingDto, {
  skipNullProperties: false,
}) {}
