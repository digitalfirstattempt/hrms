import type { Role } from '@fa/shared';
import { vendorSeatOf, vendorSeatSelect } from '../candidates/vendor-seat.js';
import { fromDbDate } from '../common/date-only.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { ClientFormBasicsResponse } from './dto/client-form-basics.response.js';

/** The candidate columns every role that may fill the form reads; the vendor's seat is added per role. */
const BASICS_SELECT = {
  name: true,
  phone: true,
  email: true,
  education: true,
  dateOfBirth: true,
  currentLocation: true,
  experienceMonths: true,
  currentCompany: true,
  sector: true,
  currentCtcPaise: true,
  expectedCtcPaise: true,
  noticePeriodDays: true,
  owner: { select: { id: true, name: true } },
  vendor: { select: { id: true, code: true, name: true } },
} satisfies Prisma.CandidateSelect;

/**
 * The candidate columns of `ClientFormBasicsResponse` (T-2564, D-22564). Read apart from `SUBMISSION_SELECT`, so they
 * ride on no list. The vendor's seat is selected only for the roles that may see it (D-432).
 */
export function clientFormBasicsSelect(role: Role) {
  return {
    ...BASICS_SELECT,
    submittedByVendorUser: vendorSeatSelect(role),
  } satisfies Prisma.CandidateSelect;
}

/** The selected candidate as the form shows it. */
export function toClientFormBasics(
  candidate: Prisma.CandidateGetPayload<{ select: typeof BASICS_SELECT }> & {
    submittedByVendorUser?: Parameters<typeof vendorSeatOf>[0];
  },
): ClientFormBasicsResponse {
  const { submittedByVendorUser, dateOfBirth, ...fields } = candidate;
  return {
    ...fields,
    dateOfBirth: fromDbDate(dateOfBirth),
    vendorSeat: vendorSeatOf(submittedByVendorUser),
  };
}
