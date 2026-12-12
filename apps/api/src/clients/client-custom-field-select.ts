import type { Prisma } from '../generated/prisma/client.js';

/** The columns a field answers with, in form order. */
export const CLIENT_CUSTOM_FIELD_SELECT = {
  id: true,
  label: true,
  type: true,
  options: true,
  required: true,
  position: true,
} as const;

/** The live fields of a client in form order (position, then oldest first). */
export const CLIENT_CUSTOM_FIELD_ORDER: Prisma.ClientCustomFieldOrderByWithRelationInput[] =
  [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];
