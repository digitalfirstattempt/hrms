import { AgencyBrandingService } from '../agency-branding/agency-branding.service.js';
import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { attachmentDisposition } from '../common/content-disposition.js';
import { MyPayslipsStatusResponse } from './dto/my-payslips-status.response.js';
import { ListPayslipsQuery } from './dto/list-payslips.query.js';
import { PayslipPage } from './dto/payslip.response.js';
import { PayrollService } from './payroll.service.js';
import { payslipFileName, payslipPdf } from './payslip-pdf.js';

/**
 * A signed-in person's own payslips (T-508, D-072). No `@Roles`: every role may call it, and the
 * service answers 403 while the `payslip.selfService` setting is off (the Owner and Accounts always pass).
 * Rows are the caller's own (`ownPayslipScope`, from the session); another person's payslip is a 404.
 */
@Controller('my-payslips')
export class MyPayslipsController {
  constructor(
    private readonly payroll: PayrollService,
    private readonly branding: AgencyBrandingService,
  ) {}

  @Get('status')
  @ApiOkResponse({ type: MyPayslipsStatusResponse })
  async status(
    @CurrentUser() user: SessionUser,
  ): Promise<MyPayslipsStatusResponse> {
    return { enabled: await this.payroll.selfServiceOpen(user) };
  }

  @Get()
  @ApiOkResponse({ type: PayslipPage })
  @ApiForbiddenResponse({ description: 'Payslips are not open to staff.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListPayslipsQuery,
  ): Promise<PayslipPage> {
    return this.payroll.listOwn(user, query);
  }

  @Get(':id/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'Your payslip as a PDF, as an attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiForbiddenResponse({ description: 'Payslips are not open to staff.' })
  @ApiNotFoundResponse({ description: 'This payslip was not found.' })
  async pdf(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const payslip = await this.payroll.findOwn(user, id);
    const bytes = payslipPdf(
      payslip,
      await this.branding.agencyName(user),
      await this.branding.invoiceBranding(user),
    );
    return new StreamableFile(bytes, {
      type: 'application/pdf',
      length: bytes.length,
      disposition: attachmentDisposition(payslipFileName(payslip)),
    });
  }
}
