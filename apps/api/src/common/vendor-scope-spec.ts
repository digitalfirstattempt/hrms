// Shared by several specs; the name keeps it out of the build (tsconfig.build.json) and is no spec of its own.

/** A tiny Prisma `where` evaluator over one stored row: AND, OR, `some`, `none`, `isNot`, `not`, `in`, `equals`, relations and equality. */
export function matchesRow(where: unknown, rec: unknown): boolean {
  if (where === null || typeof where !== 'object') return where === rec;
  if (rec === null || rec === undefined) return false;
  const r = rec as Record<string, unknown>;
  return Object.entries(where as Record<string, unknown>).every(
    ([key, cond]) => {
      if (key === 'AND')
        return (cond as unknown[]).every((w) => matchesRow(w, rec));
      if (key === 'OR')
        return (cond as unknown[]).some((w) => matchesRow(w, rec));
      const value = r[key];
      if (cond !== null && typeof cond === 'object') {
        if ('some' in cond) {
          return (value as unknown[]).some((v) => matchesRow(cond.some, v));
        }
        if ('none' in cond) {
          return !(value as unknown[]).some((v) => matchesRow(cond.none, v));
        }
        if ('isNot' in cond) return !matchesRow(cond.isNot, value);
        if ('not' in cond) return value !== cond.not;
        if ('in' in cond) return (cond.in as unknown[]).includes(value);
        // A case-insensitive `equals` (the BRANCH record scope's branch match).
        if ('equals' in cond) {
          return (
            typeof value === 'string' &&
            value.toLowerCase() === String(cond.equals).toLowerCase()
          );
        }
      }
      return matchesRow(cond, value);
    },
  );
}

/** A vendor's row a TL or Recruiter reads: their own, or one of a job they are put on, not covering (D-22486). Spelled out on purpose. */
export const partnerRows = (me: string, agencyId: string) => ({
  OR: [
    { ownerId: me },
    {
      requirement: {
        assignments: { some: { userId: me } },
        covers: { none: { status: 'ACTIVE', toUserId: me } },
        client: { agencyId },
      },
    },
  ],
});

/** The submissions a TL or Recruiter reads: staff rows in `staff`, vendor rows only as `partnerRows` (D-22486a). */
export const readRows = (me: string, agencyId: string, staff: object) => ({
  OR: [
    { AND: [{ candidate: { vendorId: null } }, staff] },
    {
      AND: [
        { candidate: { vendorId: { not: null } } },
        partnerRows(me, agencyId),
      ],
    },
  ],
});

/** The submissions a Recruiter with the default record scope reads. */
export const recruiterRows = (me: string, agencyId: string) =>
  readRows(me, agencyId, { ownerId: me });

/** The candidates a TL or Recruiter reads: staff ones in `staff`, a vendor's as its owner or through such a row (D-22486a). */
export const readCandidates = (
  me: string,
  agencyId: string,
  staff: object,
) => ({
  OR: [
    { AND: [{ vendorId: null }, staff] },
    {
      AND: [
        { vendorId: { not: null } },
        {
          OR: [
            { ownerId: me },
            {
              submissions: {
                some: {
                  AND: [
                    {
                      archivedAt: null,
                      candidate: { archivedAt: null },
                      requirement: { archivedAt: null },
                    },
                    partnerRows(me, agencyId),
                  ],
                },
              },
            },
          ],
        },
      ],
    },
  ],
});

/** The candidates a Recruiter reads: `readCandidates`, and a staff one while they own a live submission on it (T-2529). */
export const recruiterCandidates = (
  me: string,
  agencyId: string,
  staff: object,
) => ({
  OR: [
    ...readCandidates(me, agencyId, staff).OR,
    {
      AND: [
        { vendorId: null },
        {
          submissions: {
            some: {
              AND: [
                {
                  archivedAt: null,
                  candidate: { archivedAt: null },
                  requirement: { archivedAt: null },
                },
                { ownerId: me },
              ],
            },
          },
        },
      ],
    },
  ],
});
