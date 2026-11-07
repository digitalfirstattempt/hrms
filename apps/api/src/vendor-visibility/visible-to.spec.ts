import { visibleTo } from './visible-to.js';

const VENDOR_ID = '00000000-0000-4000-8000-0000000000a1';
const AGENCY = '00000000-0000-4000-8000-000000000001';
const vendor = {
  id: VENDOR_ID,
  agencyId: AGENCY,
  verificationStatus: 'APPROVED',
} as const;
const OPEN = { cutoff: null };

/** The rules every portal read applies after the shared-with-vendor part, in the order `visibleTo` builds them. */
const common = [
  { archivedAt: null },
  { status: 'OPEN' },
  { approvalStatus: 'APPROVED' },
  { client: { archivedAt: null } },
];

describe('visibleTo (the requirement-assignment guard)', () => {
  it.each(['PENDING_REVIEW', 'IN_VERIFICATION', 'REJECTED'] as const)(
    'matches no job for a %s vendor, published ones included (T-846, D-295)',
    (verificationStatus) => {
      expect(
        visibleTo(
          { id: VENDOR_ID, agencyId: AGENCY, verificationStatus },
          OPEN,
        ),
      ).toEqual({
        id: { in: [] },
      });
    },
  );

  it('needs the shared-with-vendor rules, then open, approved, not archived, client not archived', () => {
    const { AND } = visibleTo(vendor, OPEN) as { AND: object[] };
    expect(AND).toHaveLength(6);
    expect(AND.slice(2)).toEqual(common);
  });

  it('is keyed on the vendor it is given, so another vendor’s id gives a different guard', () => {
    const other = '00000000-0000-4000-8000-0000000000a2';
    const another = {
      id: other,
      agencyId: AGENCY,
      verificationStatus: 'APPROVED',
    } as const;
    expect(JSON.stringify(visibleTo(another, OPEN))).toContain(other);
    expect(JSON.stringify(visibleTo(another, OPEN))).not.toContain(VENDOR_ID);
  });

  it('always shows a job assigned to the vendor, whatever the window (D-360)', () => {
    const cutoff = new Date('2026-11-01T00:00:00Z');
    const { AND } = visibleTo(vendor, { cutoff }) as { AND: object[] };
    const shown = (AND[1] as { OR: object[] }).OR;
    expect(shown[0]).toEqual({
      vendorAssignments: { some: { vendorId: VENDOR_ID } },
    });
  });

  it('adds the head-start window to a published job only while the vendor has a cutoff', () => {
    const cutoff = new Date('2026-11-01T00:00:00Z');
    const windowed = JSON.stringify(visibleTo(vendor, { cutoff }));
    expect(windowed).toContain(
      '"publishedAt":{"lte":"2026-11-01T00:00:00.000Z"}',
    );
    expect(JSON.stringify(visibleTo(vendor, OPEN))).not.toContain(
      'publishedAt',
    );
  });

  it('lets this vendor’s override beat the job-wide one, and a hold beat the window (D-361)', () => {
    const { AND } = visibleTo(vendor, OPEN) as {
      AND: { OR: { publishedToVendors: boolean; OR: object[] }[] }[];
    };
    const published = AND[1].OR[1];
    expect(published.publishedToVendors).toBe(true);
    const [force, rest] = published.OR as [object, { AND: object[] }];
    expect(force).toEqual({
      visibilityOverrides: {
        some: { vendorId: VENDOR_ID, mode: 'FORCE_VISIBLE' },
      },
    });
    // No override of its own for this vendor, else the job-wide one decides.
    expect(rest.AND[0]).toEqual({
      visibilityOverrides: { none: { vendorId: VENDOR_ID } },
    });
    expect(JSON.stringify(rest.AND[1])).toContain(
      '{"visibilityOverrides":{"none":{"vendorId":null,"mode":"HOLD"}}}',
    );
  });
});
