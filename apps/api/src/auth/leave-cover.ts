import type { Prisma } from '../generated/prisma/client.js';

/** Approved leave covering `day`, for a relation filter on the person. */
export function approvedLeaveOn(day: Date): Prisma.LeaveRequestWhereInput {
  return {
    status: 'APPROVED',
    startDate: { lte: day },
    endDate: { gte: day },
  };
}

/** What a leave must tell about the day it covers (T-760, D-078). */
export const LEAVE_COVER_SELECT = {
  startDate: true,
  endDate: true,
  startHalf: true,
  endHalf: true,
} satisfies Prisma.LeaveRequestSelect;
