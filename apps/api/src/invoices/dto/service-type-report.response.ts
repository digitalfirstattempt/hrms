import { ApiProperty } from '@nestjs/swagger';
import { AGREEMENT_SERVICE_TYPES, type AgreementServiceType } from '@fa/shared';

/** Issued invoices of one service type (T-1913, D-1913). */
export class ServiceTypeReportRow {
  @ApiProperty({ enum: AGREEMENT_SERVICE_TYPES })
  serviceType: AgreementServiceType;

  @ApiProperty({ type: 'integer', minimum: 0 })
  invoiceCount: number;

  @ApiProperty({ type: Number, description: 'Taxable value, integer paise.' })
  subtotalPaise: number;

  @ApiProperty({
    type: Number,
    description: 'Invoice total with GST, integer paise.',
  })
  totalPaise: number;
}

/** Billing split by service type: always one row for each service, zero when nothing was billed. */
export class ServiceTypeReport {
  @ApiProperty({ type: [ServiceTypeReportRow] })
  items: ServiceTypeReportRow[];
}
