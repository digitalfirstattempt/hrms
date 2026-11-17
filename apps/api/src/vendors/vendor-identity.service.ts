import {
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  canRevealVendorIdentity,
  stepsUsingField,
  VENDOR_IDENTITY_SECRET_FIELDS,
  type VendorIdentityField,
  type VendorIdentitySecretField,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  blindIndex,
  blindIndexCandidates,
  blindIndexKeyIdOf,
  decryptField,
  encryptField,
  IdentityDecryptError,
  keyIdOf,
  type KeyRing,
} from '../employees/identity/identity-crypto.js';
import { fieldKeyRing } from '../employees/identity/identity-keys.js';
import type { KeyRotationReport } from '../employees/employee-identity.service.js';
import { vendorScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { UpdateVendorIdentityDto } from './dto/vendor-identity.dto.js';
import type {
  RevealedVendorIdentityResponse,
  VendorIdentityResponse,
} from './dto/vendor-verification.response.js';
import { findVendorInScope, VENDOR_NOT_FOUND } from './vendor-access.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOTHING_STORED = 'Nothing is stored for this field.';
const FROZEN =
  'Reopen the review before you change the identity and bank details of this vendor.';
const NO_REVEAL = 'You do not have permission to reveal this detail.';
const UNREADABLE =
  'This value could not be read. Ask whoever runs the server to check the encryption key.';

/** The cipher column of each secret field; also the second part of the AAD. */
const CIPHER_COLUMN = {
  AADHAAR: 'aadhaarCipher',
  PAN: 'panCipher',
  COMPANY_PAN: 'companyPanCipher',
  BANK_ACCOUNT: 'bankAccountCipher',
  GSTIN: 'gstinCipher',
} as const satisfies Record<VendorIdentitySecretField, string>;
type CipherColumn = (typeof CIPHER_COLUMN)[VendorIdentitySecretField];

/**
 * The secrets with a blind index (T-846d, D-936): the column and the kind that goes into the HMAC input. A PAN and a
 * company PAN share one kind, so a PAN held as another vendor's company PAN is found too.
 */
const BLIND = {
  PAN: { column: 'panBlind', kind: 'PAN' },
  COMPANY_PAN: { column: 'companyPanBlind', kind: 'PAN' },
  BANK_ACCOUNT: { column: 'bankAccountBlind', kind: 'BANK_ACCOUNT' },
} as const;
type BlindField = keyof typeof BLIND;
type BlindColumn = (typeof BLIND)[BlindField]['column'];
const BLIND_FIELDS = Object.keys(BLIND) as BlindField[];

function blindContext(agencyId: string, kind: string): string {
  return `vendor_identities.${kind}.${agencyId}`;
}

/** What a masked value shows: the last 4 characters, never the length. */
const MASK: Record<VendorIdentitySecretField, (plain: string) => string> = {
  AADHAAR: (plain) => `XXXX XXXX ${plain.slice(-4)}`,
  PAN: (plain) => `XXXXXX${plain.slice(-4)}`,
  COMPANY_PAN: (plain) => `XXXXXX${plain.slice(-4)}`,
  BANK_ACCOUNT: (plain) => `XXXXXX${plain.slice(-4)}`,
  GSTIN: (plain) => `XXXXXXXXXXX${plain.slice(-4)}`,
};

/** Request key of each secret field. */
const DTO_KEY = {
  AADHAAR: 'aadhaar',
  PAN: 'pan',
  COMPANY_PAN: 'companyPan',
  BANK_ACCOUNT: 'bankAccount',
  GSTIN: 'gstin',
} as const satisfies Record<
  VendorIdentitySecretField,
  keyof UpdateVendorIdentityDto
>;

/** The plain fields: request and column name, and the log field. */
const PLAIN_FIELDS = [
  ['authorizedPersonName', 'AUTHORIZED_PERSON_NAME'],
  ['bankName', 'BANK_NAME'],
  ['ifsc', 'IFSC'],
  ['accountHolderName', 'ACCOUNT_HOLDER_NAME'],
] as const satisfies readonly (readonly [
  keyof UpdateVendorIdentityDto,
  VendorIdentityField,
])[];

export const IDENTITY_SELECT = {
  aadhaarCipher: true,
  panCipher: true,
  companyPanCipher: true,
  bankAccountCipher: true,
  gstinCipher: true,
  panBlind: true,
  companyPanBlind: true,
  bankAccountBlind: true,
  authorizedPersonName: true,
  bankName: true,
  ifsc: true,
  accountHolderName: true,
  updatedAt: true,
} satisfies Prisma.VendorIdentitySelect;
type IdentityRow = Prisma.VendorIdentityGetPayload<{
  select: typeof IDENTITY_SELECT;
}>;

/** Which fields are on file, never what they hold. Used by the verification steps. */
export function filledFields(
  row: IdentityRow | null,
): Set<VendorIdentityField> {
  const filled = new Set<VendorIdentityField>();
  if (!row) return filled;
  for (const field of VENDOR_IDENTITY_SECRET_FIELDS) {
    if (row[CIPHER_COLUMN[field]] !== null) filled.add(field);
  }
  for (const [key, field] of PLAIN_FIELDS) {
    if (row[key] !== null) filled.add(field);
  }
  return filled;
}

const ROTATE_BATCH = 100;
const IDENTITY_SELECT_WITH_ID = {
  ...IDENTITY_SELECT,
  id: true,
  vendorId: true,
} satisfies Prisma.VendorIdentitySelect;

/**
 * A vendor's Aadhaar, PAN, company PAN and bank account (T-846, D-294), encrypted like an employee's (D-096) with the
 * same key ring and a vendor AAD. With `EmployeeIdentityService`, the only code that imports the crypto. Every reveal
 * and every changed field is logged in `vendor_identity_events` (never a value). Callers: the controller's `@Roles`
 * (Owner, Manager and Accounts read and reveal; Owner and Manager write) plus `vendorScope` here.
 */
@Injectable()
export class VendorIdentityService {
  private readonly logger = new Logger(VendorIdentityService.name);
  private readonly ring: KeyRing;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.ring = fieldKeyRing(config);
  }

  async read(
    caller: Caller,
    vendorId: string,
  ): Promise<VendorIdentityResponse> {
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const row = await this.prisma.vendorIdentity.findUnique({
      where: { vendorId },
      select: IDENTITY_SELECT,
    });
    return this.masked(
      vendorId,
      row,
      await this.duplicates(caller, vendorId, row),
    );
  }

  /**
   * Sets or clears fields and logs one `CHANGED` event per field that really changed. Locks the vendor row, and is 409
   * once the review is decided (reopen it first). A changed field puts the steps that use it back to Not checked.
   */
  async update(
    caller: Caller,
    vendorId: string,
    dto: UpdateVendorIdentityDto,
  ): Promise<VendorIdentityResponse> {
    const vendor = await findVendorInScope(
      this.prisma,
      caller,
      vendorId,
      { vendorType: true },
      true,
    );
    const result = await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<
        { verificationStatus: string }[]
      >`SELECT "verificationStatus" FROM "vendors"
        WHERE "id" = ${vendorId} AND "archivedAt" IS NULL FOR UPDATE`;
      if (!locked) throw new NotFoundException(VENDOR_NOT_FOUND);
      if (
        locked.verificationStatus === 'APPROVED' ||
        locked.verificationStatus === 'REJECTED'
      ) {
        throw new ConflictException(FROZEN);
      }
      const existing = await tx.vendorIdentity.findUnique({
        where: { vendorId },
        select: IDENTITY_SELECT,
      });
      const data: Partial<
        Record<
          CipherColumn | BlindColumn | (typeof PLAIN_FIELDS)[number][0],
          string | null
        >
      > = {};
      const changed: VendorIdentityField[] = [];
      for (const field of VENDOR_IDENTITY_SECRET_FIELDS) {
        const next = dto[DTO_KEY[field]];
        if (next === undefined) continue;
        const column = CIPHER_COLUMN[field];
        const stored = existing?.[column] ?? null;
        if (
          next === null
            ? stored === null
            : this.sameValue(vendorId, column, stored, next)
        ) {
          continue;
        }
        data[column] =
          next === null
            ? null
            : encryptField(this.ring, next, aad(column, vendorId));
        if (field in BLIND) {
          const blind = BLIND[field as BlindField];
          data[blind.column] =
            next === null
              ? null
              : blindIndex(
                  this.ring,
                  next,
                  blindContext(caller.agencyId, blind.kind),
                );
        }
        changed.push(field);
      }
      for (const [key, field] of PLAIN_FIELDS) {
        const next = dto[key];
        if (next === undefined || next === (existing?.[key] ?? null)) continue;
        data[key] = next;
        changed.push(field);
      }
      if (changed.length === 0) return { row: existing };

      const row = await tx.vendorIdentity.upsert({
        where: { vendorId },
        create: { ...data, vendorId, updatedById: caller.id },
        update: { ...data, updatedById: caller.id },
        select: IDENTITY_SELECT,
      });
      await tx.vendorIdentityEvent.createMany({
        data: changed.map((field) => ({
          vendorId,
          field,
          kind: 'CHANGED' as const,
          actorId: caller.id,
        })),
      });
      const reset = new Set(
        changed.flatMap((field) => stepsUsingField(vendor.vendorType, field)),
      );
      if (reset.size > 0) {
        await tx.vendorVerificationStep.updateMany({
          where: {
            vendorId,
            step: { in: [...reset] },
            status: { not: 'PENDING' },
          },
          data: {
            status: 'PENDING',
            note: null,
            decidedById: null,
            decidedAt: null,
          },
        });
      }
      return { row };
    });
    return this.masked(
      vendorId,
      result.row,
      await this.duplicates(caller, vendorId, result.row),
    );
  }

  /**
   * Which of the PAN, company PAN and bank account another live vendor of the agency also holds (T-846d, D-936).
   * Found by the keyed blind index only; it answers which fields, never whose vendor or what value.
   */
  private async duplicates(
    caller: Caller,
    vendorId: string,
    row: IdentityRow | null,
  ): Promise<VendorIdentitySecretField[]> {
    if (!row) return [];
    await this.backfillBlind(caller.agencyId);
    const found: VendorIdentitySecretField[] = [];
    for (const field of BLIND_FIELDS) {
      const stored = row[CIPHER_COLUMN[field]];
      if (stored === null) continue;
      const kind = BLIND[field].kind;
      const candidates = blindIndexCandidates(
        this.ring,
        this.decrypt(vendorId, field, stored),
        blindContext(caller.agencyId, kind),
      );
      const columns: BlindColumn[] =
        kind === 'PAN' ? ['panBlind', 'companyPanBlind'] : ['bankAccountBlind'];
      const other = await this.prisma.vendorIdentity.findFirst({
        where: {
          vendorId: { not: vendorId },
          // Only vendors the caller may see, so a duplicate never reveals one outside their scope.
          vendor: {
            AND: [
              { agencyId: caller.agencyId, archivedAt: null },
              vendorScope(caller),
            ],
          },
          OR: columns.map((column) => ({ [column]: { in: candidates } })),
        },
        select: { id: true },
      });
      if (other) found.push(field);
    }
    return found;
  }

  /**
   * Gives the blind index to rows saved before T-846d (a cipher with no blind), so a duplicate of their value is found
   * without waiting for `identity:rotate`. Cheap once nothing is missing: one indexed-free count-like read.
   */
  private async backfillBlind(agencyId: string): Promise<void> {
    let after: string | undefined;
    for (;;) {
      const rows = await this.prisma.vendorIdentity.findMany({
        where: {
          vendor: { agencyId },
          ...(after === undefined ? {} : { id: { gt: after } }),
          OR: [
            { panCipher: { not: null }, panBlind: null },
            { companyPanCipher: { not: null }, companyPanBlind: null },
            { bankAccountCipher: { not: null }, bankAccountBlind: null },
          ],
        },
        orderBy: { id: 'asc' },
        take: ROTATE_BATCH,
        select: IDENTITY_SELECT_WITH_ID,
      });
      for (const row of rows) {
        for (const field of BLIND_FIELDS) {
          const stored = row[CIPHER_COLUMN[field]];
          const { column, kind } = BLIND[field];
          if (stored === null || row[column] !== null) continue;
          try {
            await this.prisma.vendorIdentity.updateMany({
              where: {
                id: row.id,
                [column]: null,
                [CIPHER_COLUMN[field]]: stored,
              },
              data: {
                [column]: blindIndex(
                  this.ring,
                  decryptField(
                    this.ring,
                    stored,
                    aad(CIPHER_COLUMN[field], row.vendorId),
                  ),
                  blindContext(agencyId, kind),
                ),
              },
            });
          } catch (error) {
            if (!(error instanceof IdentityDecryptError)) throw error;
            // Left unindexed; `read` reports the unreadable value on its own.
            this.logger.error(
              `The ${field} value of vendor ${row.vendorId} could not be indexed.`,
            );
          }
        }
      }
      if (rows.length < ROTATE_BATCH) return;
      after = rows[rows.length - 1]?.id;
    }
  }

  /** One secret value in plain text, logged in the same transaction before it is returned. */
  async reveal(
    caller: Caller,
    vendorId: string,
    field: VendorIdentitySecretField,
  ): Promise<RevealedVendorIdentityResponse> {
    // Role first, before anything is looked up (D-294).
    if (!canRevealVendorIdentity(caller.role, field)) {
      throw new ForbiddenException(NO_REVEAL);
    }
    await findVendorInScope(this.prisma, caller, vendorId, { id: true }, false);
    const column = CIPHER_COLUMN[field];
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.vendorIdentity.findUnique({
        where: { vendorId },
        select: IDENTITY_SELECT,
      });
      const stored = row?.[column] ?? null;
      if (stored === null) throw new NotFoundException(NOTHING_STORED);
      const value = this.decrypt(vendorId, field, stored);
      await tx.vendorIdentityEvent.create({
        data: { vendorId, field, kind: 'REVEALED', actorId: caller.id },
      });
      return { field, value };
    });
  }

  /** Which fields are on file for the vendor, for the verification steps. */
  async filled(
    db: Pick<Prisma.TransactionClient, 'vendorIdentity'>,
    vendorId: string,
  ): Promise<Set<VendorIdentityField>> {
    return filledFields(
      await db.vendorIdentity.findUnique({
        where: { vendorId },
        select: IDENTITY_SELECT,
      }),
    );
  }

  /** Re-encrypts every vendor value not on the writing key (same rules as `EmployeeIdentityService.rotateKeys`). */
  async rotateKeys(batchSize = ROTATE_BATCH): Promise<KeyRotationReport> {
    const writeKeyId = this.ring.writeKeyId;
    const report: KeyRotationReport = {
      writeKeyId,
      rotated: 0,
      skipped: 0,
      failed: 0,
      rowsByKeyId: {},
    };
    let after: string | undefined;
    for (;;) {
      const rows = await this.prisma.vendorIdentity.findMany({
        where: after === undefined ? {} : { id: { gt: after } },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: {
          id: true,
          vendorId: true,
          aadhaarCipher: true,
          panCipher: true,
          companyPanCipher: true,
          bankAccountCipher: true,
          gstinCipher: true,
          panBlind: true,
          companyPanBlind: true,
          bankAccountBlind: true,
          vendor: { select: { agencyId: true } },
          updatedAt: true,
        },
      });
      for (const row of rows) {
        const data: Partial<Record<CipherColumn, string>> = {};
        const kept = new Set<string>();
        for (const field of VENDOR_IDENTITY_SECRET_FIELDS) {
          const column = CIPHER_COLUMN[field];
          const stored = row[column];
          if (stored === null) continue;
          const keyId = keyIdOf(stored);
          if (keyId === writeKeyId) {
            kept.add(keyId);
            continue;
          }
          try {
            const rowAad = aad(column, row.vendorId);
            data[column] = encryptField(
              this.ring,
              decryptField(this.ring, stored, rowAad),
              rowAad,
            );
          } catch (error) {
            if (!(error instanceof IdentityDecryptError)) throw error;
            report.failed += 1;
            if (keyId !== null) kept.add(keyId);
            this.logger.error(
              `The ${field} value of vendor ${row.vendorId} could not be decrypted; it was left as it is.`,
            );
          }
        }
        const columns = Object.keys(data) as CipherColumn[];
        // Blind indexes follow the writing key, and rows from before T-846d get theirs here (D-936).
        const blindData: Partial<Record<BlindColumn, string>> = {};
        for (const field of BLIND_FIELDS) {
          const stored = row[CIPHER_COLUMN[field]];
          const { column, kind } = BLIND[field];
          const current = row[column];
          if (stored === null) continue;
          if (current !== null && blindIndexKeyIdOf(current) === writeKeyId) {
            continue;
          }
          try {
            blindData[column] = blindIndex(
              this.ring,
              decryptField(
                this.ring,
                stored,
                aad(CIPHER_COLUMN[field], row.vendorId),
              ),
              blindContext(row.vendor.agencyId, kind),
            );
          } catch (error) {
            if (!(error instanceof IdentityDecryptError)) throw error;
          }
        }
        if (columns.length > 0 || Object.keys(blindData).length > 0) {
          const { count } = await this.prisma.vendorIdentity.updateMany({
            where: {
              id: row.id,
              aadhaarCipher: row.aadhaarCipher,
              panCipher: row.panCipher,
              companyPanCipher: row.companyPanCipher,
              bankAccountCipher: row.bankAccountCipher,
              gstinCipher: row.gstinCipher,
            },
            data: { ...data, ...blindData, updatedAt: row.updatedAt },
          });
          if (count === 1) {
            report.rotated += columns.length;
            kept.add(writeKeyId);
          } else {
            report.skipped += 1;
            for (const column of columns) {
              const keyId = keyIdOf(row[column] ?? '');
              if (keyId !== null) kept.add(keyId);
            }
          }
        }
        for (const keyId of kept) {
          report.rowsByKeyId[keyId] = (report.rowsByKeyId[keyId] ?? 0) + 1;
        }
      }
      if (rows.length < batchSize) return report;
      after = rows[rows.length - 1]?.id;
    }
  }

  private masked(
    vendorId: string,
    row: IdentityRow | null,
    duplicates: VendorIdentitySecretField[],
  ): VendorIdentityResponse {
    const mask = (field: VendorIdentitySecretField): string | null => {
      const stored = row?.[CIPHER_COLUMN[field]] ?? null;
      return stored === null
        ? null
        : MASK[field](this.decrypt(vendorId, field, stored));
    };
    return {
      aadhaar: mask('AADHAAR'),
      pan: mask('PAN'),
      companyPan: mask('COMPANY_PAN'),
      bankAccount: mask('BANK_ACCOUNT'),
      gstin: mask('GSTIN'),
      duplicates,
      authorizedPersonName: row?.authorizedPersonName ?? null,
      bankName: row?.bankName ?? null,
      ifsc: row?.ifsc ?? null,
      accountHolderName: row?.accountHolderName ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  /** True when `stored` decrypts to `next`; a value that no longer decrypts counts as different. */
  private sameValue(
    vendorId: string,
    column: CipherColumn,
    stored: string | null,
    next: string,
  ): boolean {
    if (stored === null) return false;
    try {
      return decryptField(this.ring, stored, aad(column, vendorId)) === next;
    } catch (error) {
      if (error instanceof IdentityDecryptError) return false;
      throw error;
    }
  }

  private decrypt(
    vendorId: string,
    field: VendorIdentitySecretField,
    stored: string,
  ): string {
    try {
      return decryptField(
        this.ring,
        stored,
        aad(CIPHER_COLUMN[field], vendorId),
      );
    } catch (error) {
      if (!(error instanceof IdentityDecryptError)) throw error;
      // Which value, never what it held.
      this.logger.error(
        `A stored vendor ${field} value could not be decrypted.`,
      );
      throw new InternalServerErrorException(UNREADABLE);
    }
  }
}

/** The additional authenticated data of a cipher column: it ties a ciphertext to its row and column. */
function aad(column: CipherColumn, vendorId: string): string {
  return `vendor_identities.${column}.${vendorId}`;
}
