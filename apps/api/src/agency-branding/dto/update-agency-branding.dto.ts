import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import {
  ACCENT_COLOR_MESSAGE,
  ACCENT_COLOR_PATTERN,
  FOOTER_NOTE_MAX,
  TAGLINE_MAX,
} from '@fa/shared';
import { trimOrNull } from '../../common/text.js';

/** A single-line text: runs of white space become one space, empty means "not set". */
const oneLineOrNull = ({ value }: { value: unknown }) => {
  const text = trimOrNull({ value });
  return typeof text === 'string' ? text.replace(/\s+/g, ' ') : text;
};

/**
 * `PUT /agency-branding` (T-827, D-690): the look of the agency's invoices. A field left out stays as it
 * is; one sent empty or null is cleared. The logo has its own route.
 */
export class UpdateAgencyBrandingDto {
  @ApiPropertyOptional({ type: String, example: '#1F4E79', nullable: true })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    const text = trimOrNull({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsString({ message: ACCENT_COLOR_MESSAGE })
  @Matches(ACCENT_COLOR_PATTERN, { message: ACCENT_COLOR_MESSAGE })
  accentColor?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: TAGLINE_MAX,
  })
  @IsOptional()
  @Transform(oneLineOrNull)
  @IsString({ message: 'Enter the tagline as text.' })
  @MaxLength(TAGLINE_MAX, {
    message: `The tagline can be at most ${TAGLINE_MAX} characters.`,
  })
  tagline?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: FOOTER_NOTE_MAX,
  })
  @IsOptional()
  @Transform(oneLineOrNull)
  @IsString({ message: 'Enter the footer line as text.' })
  @MaxLength(FOOTER_NOTE_MAX, {
    message: `The footer line can be at most ${FOOTER_NOTE_MAX} characters.`,
  })
  footerNote?: string | null;
}
