import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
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
  type KeyRing,
} from './identity/identity-crypto.js';
import { fieldKeyRing } from './identity/identity-keys.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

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
} as const satisfies Record<IdentitySecretField, string>;

type CipherColumn = (typeof CIPHER_COLUMN)[IdentitySecretField];

/** What a masked value shows: the last 4 characters, never the length. */
const MASK: Record<IdentitySecretField, (plain: string) => string> = {
  AADHAAR: (plain) => `XXXX XXXX ${plain.slice(-4)}`,
  PAN: (plain) => `XXXXXX${plain.slice(-4)}`,
  BANK_ACCOUNT: (plain) => `XXXXXX${plain.slice(-4)}`,
};

/** Request field of each secret field. */
const DTO_KEY = {
  AADHAAR: 'aadhaar',
  PAN: 'pan',
  BANK_ACCOUNT: 'bankAccount',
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
  bankName: true,
  ifsc: true,
  accountHolderName: true,
  updatedAt: true,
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

/**
 * Employee Aadhaar, PAN and bank account (T-407, D-096). The only code that imports the crypto
 * (`identity/identity-crypto.ts`): the three secret columns are encrypted before they reach the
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
        WHERE "id" = ${employeeId} AND "archivedAt" IS NULL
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
   * 403 when this caller may not see this person's details, 404 when the person does not exist
   * (any person, archived too). Access is checked first, so a caller without it learns nothing
   * about who exists.
   */
  private async assertReadable(caller: Caller, employeeId: string) {
    if (!canReadEmployeeIdentity(caller, employeeId)) {
      throw new ForbiddenException(NO_ACCESS);
    }
    const person = await this.prisma.user.findUnique({
      where: { id: employeeId },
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
