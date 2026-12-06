import { inAgency } from '../common/agency.js';
import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  canManageEmployeeIdentity,
  canReadEmployeeIdentity,
  canWriteEmployeeIdentity,
  IDENTITY_SECRET_FIELDS,
  type IdentityField,
  type IdentitySecretField,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  EmployeeIdentityResponse,
  RevealedIdentityResponse,
} from './dto/employee-identity.response.js';
import type { UpdateEmployeeIdentityDto } from './dto/update-employee-identity.dto.js';
import {
  decryptField,
  encryptField,
  IdentityDecryptError,
  keyIdOf,
  type KeyRing,
} from './identity/identity-crypto.js';
import { fieldKeyRing } from './identity/identity-keys.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND_PERSON = 'This person was not found.';
const NO_ACCESS =
  "You do not have permission to see this person's identity and bank details.";
const NO_WRITE =
  "You do not have permission to change this person's identity and bank details.";
const NO_OWN_WRITE = "You can't change your own identity and bank details.";
const NOTHING_STORED = 'Nothing is stored for this field.';
const UNREADABLE =
  'This value could not be read. Ask whoever runs the server to check the encryption key.';

/** The cipher column of each secret field. It is also the second part of the AAD. */
const CIPHER_COLUMN = {
  AADHAAR: 'aadhaarCipher',
  PAN: 'panCipher',
  BANK_ACCOUNT: 'bankAccountCipher',
  UAN: 'uanCipher',
  ESIC_NUMBER: 'esicNumberCipher',
} as const satisfies Record<IdentitySecretField, string>;

type CipherColumn = (typeof CIPHER_COLUMN)[IdentitySecretField];

/** What a masked value shows: the last 4 characters, never the length. */
const MASK: Record<IdentitySecretField, (plain: string) => string> = {
  AADHAAR: (plain) => `XXXX XXXX ${plain.slice(-4)}`,
  PAN: (plain) => `XXXXXX${plain.slice(-4)}`,
  BANK_ACCOUNT: (plain) => `XXXXXX${plain.slice(-4)}`,
  UAN: (plain) => `XXXXXXXX${plain.slice(-4)}`,
  ESIC_NUMBER: (plain) => `XXXXXX${plain.slice(-4)}`,
};

/** Request field of each secret field. */
const DTO_KEY = {
  AADHAAR: 'aadhaar',
  PAN: 'pan',
  BANK_ACCOUNT: 'bankAccount',
  UAN: 'uan',
  ESIC_NUMBER: 'esicNumber',
} as const satisfies Record<
  IdentitySecretField,
  keyof UpdateEmployeeIdentityDto
>;

/** The plain fields, their request key and their log field. */
const PLAIN_FIELDS = [
  ['bankName', 'BANK_NAME'],
  ['ifsc', 'IFSC'],
  ['accountHolderName', 'ACCOUNT_HOLDER_NAME'],
] as const satisfies readonly (readonly [
  keyof UpdateEmployeeIdentityDto,
  IdentityField,
])[];

const IDENTITY_SELECT = {
  aadhaarCipher: true,
  panCipher: true,
  bankAccountCipher: true,
  uanCipher: true,
  esicNumberCipher: true,
  bankName: true,
  ifsc: true,
  accountHolderName: true,
  updatedAt: true,
} satisfies Prisma.EmployeeIdentitySelect;

const IDENTITY_SELECT_WITH_USER = {
  ...IDENTITY_SELECT,
  userId: true,
} satisfies Prisma.EmployeeIdentitySelect;

/** The columns a write may set; a key left out is unchanged. */
type IdentityColumns = Partial<
  Record<
    CipherColumn | 'bankName' | 'ifsc' | 'accountHolderName',
    string | null
  >
>;

type IdentityRow = Prisma.EmployeeIdentityGetPayload<{
  select: typeof IDENTITY_SELECT;
}>;

/** Rows read per batch by `rotateKeys`. */
const ROTATE_BATCH = 100;

/**
 * What `rotateKeys` did, by counts and key ids only (never a value). `rowsByKeyId` is, after the
 * run, how many rows still hold at least one value written with each key id, the writing key's
 * included. A value whose format has no key id counts in `failed` only.
 */
export type KeyRotationReport = {
  writeKeyId: string;
  /** Values re-encrypted with the writing key. */
  rotated: number;
  /** Rows changed by someone else during the run, left as they were; a second run picks them up. */
  skipped: number;
  /** Values that could not be decrypted (unknown key id, wrong key, tampered), left as they were. */
  failed: number;
  rowsByKeyId: Record<string, number>;
};

/**
 * Employee Aadhaar, PAN, bank account, UAN and ESIC number (T-407, D-096, T-1180, D-440). The only code that imports the crypto
 * (`identity/identity-crypto.ts`): the five secret columns are encrypted before they reach the
 * database and decrypted only to mask one person's value or to reveal it, and every reveal and
 * every change is logged in `employee_identity_events` (never a value). The key ring is read in
 * the constructor, so the API refuses to start on a key it cannot use.
 *
 * Access is not a data-scope builder (like documents, D-056): the Owner and Accounts reach every
 * employee's, an employee their own, and everyone else gets 403 before anything is looked up.
 * Accounts never write their own. Nothing here logs, throws or returns a plain value except the
 * one `reveal` answer.
 */
@Injectable()
export class EmployeeIdentityService {
  private readonly logger = new Logger(EmployeeIdentityService.name);
  private readonly ring: KeyRing;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.ring = fieldKeyRing(config);
  }

  /** The person's identity and bank details, masked. All `null` when nothing is stored yet. */
  async read(
    caller: Caller,
    employeeId: string,
  ): Promise<EmployeeIdentityResponse> {
    await this.assertReadable(caller, employeeId);
    const row = await this.prisma.employeeIdentity.findUnique({
      where: { userId: employeeId },
      select: IDENTITY_SELECT,
    });
    return this.masked(employeeId, row);
  }

  /**
   * Sets or clears fields (a field left out is unchanged, `null` clears) and writes one `CHANGED`
   * event per field that really changed, in the same transaction. The person's row is locked
   * first so two edits at once cannot log the same change twice.
   */
  async update(
    caller: Caller,
    employeeId: string,
    dto: UpdateEmployeeIdentityDto,
  ): Promise<EmployeeIdentityResponse> {
    if (!canWriteEmployeeIdentity(caller, employeeId)) {
      throw new ForbiddenException(
        employeeId === caller.id && canReadEmployeeIdentity(caller, employeeId)
          ? NO_OWN_WRITE
          : NO_WRITE,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const [person] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "users"
        WHERE "id" = ${employeeId} AND "agencyId" = ${caller.agencyId}
          AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!person) throw new NotFoundException(NOT_FOUND_PERSON);
      const existing = await tx.employeeIdentity.findUnique({
        where: { userId: employeeId },
        select: IDENTITY_SELECT,
      });

      const data: IdentityColumns = {};
      const changed: IdentityField[] = [];
      for (const field of IDENTITY_SECRET_FIELDS) {
        const next = dto[DTO_KEY[field]];
        if (next === undefined) continue;
        const column = CIPHER_COLUMN[field];
        const stored = existing?.[column] ?? null;
        if (
          next === null
            ? stored === null
            : this.sameValue(employeeId, column, stored, next)
        ) {
          continue;
        }
        data[column] =
          next === null
            ? null
            : encryptField(this.ring, next, aad(column, employeeId));
        changed.push(field);
      }
      for (const [key, field] of PLAIN_FIELDS) {
        const next = dto[key];
        if (next === undefined || next === (existing?.[key] ?? null)) continue;
        data[key] = next;
        changed.push(field);
      }
      if (changed.length === 0) return this.masked(employeeId, existing);

      const row = await tx.employeeIdentity.upsert({
        where: { userId: employeeId },
        create: { ...data, userId: employeeId, updatedById: caller.id },
        update: { ...data, updatedById: caller.id },
        select: IDENTITY_SELECT,
      });
      await tx.employeeIdentityEvent.createMany({
        data: changed.map((field) => ({
          employeeId,
          field,
          kind: 'CHANGED' as const,
          actorId: caller.id,
        })),
      });
      return this.masked(employeeId, row);
    });
  }

  /**
   * One secret value in plain text. The `REVEALED` row is written in the same transaction, before
   * the value is returned, so a reveal that could not be logged is not given. Every reveal is
   * logged, a person's own too. The controller adds `Cache-Control: no-store`.
   */
  async reveal(
    caller: Caller,
    employeeId: string,
    field: IdentitySecretField,
  ): Promise<RevealedIdentityResponse> {
    await this.assertReadable(caller, employeeId);
    const column = CIPHER_COLUMN[field];
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.employeeIdentity.findUnique({
        where: { userId: employeeId },
        select: IDENTITY_SELECT,
      });
      const stored = row?.[column] ?? null;
      if (stored === null) throw new NotFoundException(NOTHING_STORED);
      const value = this.decrypt(employeeId, field, stored);
      await tx.employeeIdentityEvent.create({
        data: { employeeId, field, kind: 'REVEALED', actorId: caller.id },
      });
      return { field, value };
    });
  }

  /**
   * The payee details of several people for a bank file (T-1023, D-393): those who have an account number and an
   * IFSC stored. Every account number revealed gets its `REVEALED` row in the same transaction, before anything is
   * returned, exactly as `reveal` does one at a time. Owner and Accounts only (403 otherwise). A person with no
   * details is left out of the result; the caller names them.
   */
  async revealPayees(
    caller: Caller,
    employeeIds: readonly string[],
  ): Promise<
    Map<
      string,
      {
        accountNumber: string;
        ifsc: string;
        bankName: string | null;
        accountHolderName: string | null;
      }
    >
  > {
    if (!canManageEmployeeIdentity(caller.role)) {
      throw new ForbiddenException(NO_ACCESS);
    }
    const payees = new Map<
      string,
      {
        accountNumber: string;
        ifsc: string;
        bankName: string | null;
        accountHolderName: string | null;
      }
    >();
    if (employeeIds.length === 0) return payees;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.employeeIdentity.findMany({
        where: {
          userId: { in: [...employeeIds] },
          // Inside the caller's agency only (T-822, D-600): a person of another agency is left out.
          user: inAgency(caller),
          bankAccountCipher: { not: null },
          ifsc: { not: null },
        },
        select: IDENTITY_SELECT_WITH_USER,
      });
      for (const row of rows) {
        if (row.bankAccountCipher === null || row.ifsc === null) continue;
        payees.set(row.userId, {
          accountNumber: this.decrypt(
            row.userId,
            'BANK_ACCOUNT',
            row.bankAccountCipher,
          ),
          ifsc: row.ifsc,
          bankName: row.bankName,
          accountHolderName: row.accountHolderName,
        });
      }
      await tx.employeeIdentityEvent.createMany({
        data: [...payees.keys()].map((employeeId) => ({
          employeeId,
          field: 'BANK_ACCOUNT' as const,
          kind: 'REVEALED' as const,
          actorId: caller.id,
        })),
      });
      return payees;
    });
  }

  /**
   * The UAN and ESIC number of several people for the statutory returns file (T-1180, D-440). Owner and Accounts
   * only (403 otherwise). Each value revealed gets its `REVEALED` row (`UAN`, `ESIC_NUMBER`) in the same
   * transaction, before anything is returned, exactly as `reveal` does one at a time. A person with neither stored
   * is left out; a person with one has the other as `null`.
   */
  async revealStatutoryIds(
    caller: Caller,
    employeeIds: readonly string[],
  ): Promise<Map<string, { uan: string | null; esicNumber: string | null }>> {
    if (!canManageEmployeeIdentity(caller.role)) {
      throw new ForbiddenException(NO_ACCESS);
    }
    const ids = new Map<
      string,
      { uan: string | null; esicNumber: string | null }
    >();
    if (employeeIds.length === 0) return ids;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.employeeIdentity.findMany({
        where: {
          userId: { in: [...employeeIds] },
          user: inAgency(caller),
          OR: [
            { uanCipher: { not: null } },
            { esicNumberCipher: { not: null } },
          ],
        },
        select: IDENTITY_SELECT_WITH_USER,
      });
      const events: {
        employeeId: string;
        field: 'UAN' | 'ESIC_NUMBER';
        kind: 'REVEALED';
        actorId: string;
      }[] = [];
      for (const row of rows) {
        const uan =
          row.uanCipher === null
            ? null
            : this.decrypt(row.userId, 'UAN', row.uanCipher);
        const esicNumber =
          row.esicNumberCipher === null
            ? null
            : this.decrypt(row.userId, 'ESIC_NUMBER', row.esicNumberCipher);
        ids.set(row.userId, { uan, esicNumber });
        const actorId = caller.id;
        if (uan !== null) {
          events.push({
            employeeId: row.userId,
            field: 'UAN',
            kind: 'REVEALED',
            actorId,
          });
        }
        if (esicNumber !== null) {
          events.push({
            employeeId: row.userId,
            field: 'ESIC_NUMBER',
            kind: 'REVEALED',
            actorId,
          });
        }
      }
      await tx.employeeIdentityEvent.createMany({ data: events });
      return ids;
    });
  }

  /**
   * Re-encrypts every secret value not written with the writing key (`FIELD_ENCRYPTION_KEY_ID`),
   * `batchSize` rows at a time in id order (D-096 rotation, T-763). Run by
   * `pnpm --filter @fa/api identity:rotate`, never by a request.
   *
   * Idempotent: a value already on the writing key is not touched, so a second run rotates nothing.
   * Each row is one `updateMany` guarded on its five ciphers as read, so a write that lands
   * between the read and the update wins and the row counts as `skipped`. The row's `updatedAt` is
   * kept and no event is written: the plain values do not change. A value that does not decrypt is
   * left as it is, counted in `failed`, and logged by employee id and field only.
   */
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
      const rows = await this.prisma.employeeIdentity.findMany({
        where: after === undefined ? {} : { id: { gt: after } },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: {
          id: true,
          userId: true,
          aadhaarCipher: true,
          panCipher: true,
          bankAccountCipher: true,
          uanCipher: true,
          esicNumberCipher: true,
          updatedAt: true,
        },
      });
      for (const row of rows) {
        const data: Partial<Record<CipherColumn, string>> = {};
        const kept = new Set<string>();
        for (const field of IDENTITY_SECRET_FIELDS) {
          const column = CIPHER_COLUMN[field];
          const stored = row[column];
          if (stored === null) continue;
          const keyId = keyIdOf(stored);
          if (keyId === writeKeyId) {
            kept.add(keyId);
            continue;
          }
          try {
            const rowAad = aad(column, row.userId);
            data[column] = encryptField(
              this.ring,
              decryptField(this.ring, stored, rowAad),
              rowAad,
            );
          } catch (error) {
            if (!(error instanceof IdentityDecryptError)) throw error;
            report.failed += 1;
            if (keyId !== null) kept.add(keyId);
            // Which value, never what it held.
            this.logger.error(
              `The ${field} value of employee ${row.userId} could not be decrypted; it was left as it is.`,
            );
          }
        }
        const columns = Object.keys(data) as CipherColumn[];
        if (columns.length > 0) {
          const { count } = await this.prisma.employeeIdentity.updateMany({
            where: {
              id: row.id,
              aadhaarCipher: row.aadhaarCipher,
              panCipher: row.panCipher,
              bankAccountCipher: row.bankAccountCipher,
              uanCipher: row.uanCipher,
              esicNumberCipher: row.esicNumberCipher,
            },
            data: { ...data, updatedAt: row.updatedAt },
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

  /**
   * 403 when this caller may not see this person's details, 404 when the person does not exist
   * (any person, archived too). Access is checked first, so a caller without it learns nothing
   * about who exists.
   */
  private async assertReadable(caller: Caller, employeeId: string) {
    if (!canReadEmployeeIdentity(caller, employeeId)) {
      throw new ForbiddenException(NO_ACCESS);
    }
    // Inside the caller's agency only (T-822, D-600): another agency's person is a 404 here too.
    const person = await this.prisma.user.findFirst({
      where: { id: employeeId, ...inAgency(caller) },
      select: { id: true },
    });
    if (!person) throw new NotFoundException(NOT_FOUND_PERSON);
  }

  private masked(
    employeeId: string,
    row: IdentityRow | null,
  ): EmployeeIdentityResponse {
    const mask = (field: IdentitySecretField): string | null => {
      const stored = row?.[CIPHER_COLUMN[field]] ?? null;
      return stored === null
        ? null
        : MASK[field](this.decrypt(employeeId, field, stored));
    };
    return {
      aadhaar: mask('AADHAAR'),
      pan: mask('PAN'),
      bankAccount: mask('BANK_ACCOUNT'),
      uan: mask('UAN'),
      esicNumber: mask('ESIC_NUMBER'),
      bankName: row?.bankName ?? null,
      ifsc: row?.ifsc ?? null,
      accountHolderName: row?.accountHolderName ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  /** True when `stored` decrypts to `next`. A value that no longer decrypts counts as different, so a write replaces it. */
  private sameValue(
    employeeId: string,
    column: CipherColumn,
    stored: string | null,
    next: string,
  ): boolean {
    if (stored === null) return false;
    try {
      return decryptField(this.ring, stored, aad(column, employeeId)) === next;
    } catch (error) {
      if (error instanceof IdentityDecryptError) return false;
      throw error;
    }
  }

  private decrypt(
    employeeId: string,
    field: IdentitySecretField,
    stored: string,
  ): string {
    try {
      return decryptField(
        this.ring,
        stored,
        aad(CIPHER_COLUMN[field], employeeId),
      );
    } catch (error) {
      if (!(error instanceof IdentityDecryptError)) throw error;
      // Which value, never what it held.
      this.logger.error(`A stored ${field} value could not be decrypted.`);
      throw new InternalServerErrorException(UNREADABLE);
    }
  }
}

/** The additional authenticated data of a cipher column: it ties a ciphertext to its row and column. */
function aad(column: CipherColumn, employeeId: string): string {
  return `employee_identities.${column}.${employeeId}`;
}
