import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { TransferType } from '@prisma/client';
import type { Request } from 'express';
import { verifyHmacSignature } from '../webhooks/hmac.util';
import { TransfersService } from './transfers.service';

@Controller()
export class TransfersController {
  constructor(private readonly transfersService: TransfersService) {}

  @Get('accounts')
  listAccounts() {
    return this.transfersService.listAccounts();
  }

  @Get('accounts/:id/statement')
  getStatement(@Param('id') id: string) {
    return this.transfersService.getStatement(id);
  }

  @Get('transfers/:id')
  getTransfer(@Param('id') id: string) {
    return this.transfersService.getTransfer(id);
  }

  @Post('transfers')
  createTransfer(
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body()
    body: {
      fromAccountId: string;
      toAccountId?: string;
      externalAccount?: string;
      amountCents: number;
      type: TransferType;
    },
  ) {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException('Header Idempotency-Key é obrigatório.');
    }
    return this.transfersService.createTransfer({
      idempotencyKey: idempotencyKey.trim(),
      ...body,
    });
  }

  @Post('webhooks/liquidante')
  webhookLiquidante(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-timestamp') timestampHeader: string | undefined,
    @Headers('x-signature-256') signatureHeader: string | undefined,
    @Body()
    body: {
      eventId: string;
      externalId: string;
      status: 'COMPLETED' | 'REJECTED';
      payload?: Record<string, unknown>;
    },
  ) {
    const secret = process.env.WEBHOOK_SECRET;
if (!secret) {
  throw new Error('WEBHOOK_SECRET não configurado.');
}
    const isValid = verifyHmacSignature({
      secret,
      timestampHeader,
      signatureHeader,
      rawBody: req.rawBody,
    });

    if (!isValid) {
      throw new UnauthorizedException('Assinatura HMAC inválida ou expirada.');
    }

    return this.transfersService.handleLiquidanteWebhook(body);
  }
}