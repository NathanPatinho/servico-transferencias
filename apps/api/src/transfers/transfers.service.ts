import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntryType, Prisma, TransferStatus, TransferType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { getBrtDayRangeUtc, validateTransferLimits } from './transfer-limits';

export interface CreateTransferInput {
  idempotencyKey: string;
  fromAccountId: string;
  toAccountId?: string;
  externalAccount?: string;
  amountCents: number;
  type: TransferType;
}

export interface LiquidanteWebhookInput {
  eventId: string;
  externalId: string;
  status: 'COMPLETED' | 'REJECTED';
  payload?: Record<string, unknown>;
}

@Injectable()
export class TransfersService {
  constructor(private readonly prisma: PrismaService) {}

  async createTransfer(input: CreateTransferInput) {
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('amountCents deve ser um inteiro positivo.');
    }

    const existing = await this.prisma.transfer.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      return existing;
    }

    if (input.type === TransferType.INTERNAL && !input.toAccountId) {
      throw new BadRequestException('toAccountId é obrigatório para INTERNAL.');
    }
    if (input.type === TransferType.EXTERNAL && !input.externalAccount) {
      throw new BadRequestException('externalAccount é obrigatório para EXTERNAL.');
    }
    if (
      input.type === TransferType.INTERNAL &&
      input.fromAccountId === input.toAccountId
    ) {
      throw new BadRequestException('Conta de origem e destino devem ser diferentes.');
    }

    let transfer;
    try {
      transfer = await this.prisma.$transaction(async (tx) => {
        const sender = await tx.account.findUnique({
          where: { id: input.fromAccountId },
        });
        if (!sender) {
          throw new NotFoundException('Conta de origem não encontrada.');
        }

        // 1. Limites no fuso de Brasília (antes de debitar)
        const { start, end } = getBrtDayRangeUtc();
        const dailyDebits = await tx.ledgerEntry.aggregate({
          where: {
            accountId: input.fromAccountId,
            type: EntryType.DEBIT,
            createdAt: { gte: start, lte: end },
          },
          _sum: { amountCents: true },
        });

        try {
          validateTransferLimits({
            amountCents: input.amountCents,
            dailySpentCents: dailyDebits._sum.amountCents ?? 0,
          });
        } catch (err) {
          throw new BadRequestException((err as Error).message);
        }

        // 2. Débito atômico condicionado ao saldo
        const debited = await tx.account.updateMany({
          where: {
            id: input.fromAccountId,
            balanceCents: { gte: input.amountCents },
          },
          data: {
            balanceCents: { decrement: input.amountCents },
          },
        });

        if (debited.count === 0) {
          throw new ConflictException('Saldo insuficiente.');
        }

        const isInternal = input.type === TransferType.INTERNAL;
        const initialStatus = isInternal
          ? TransferStatus.COMPLETED
          : TransferStatus.PENDING;

        // 3. Cria transferência
        const created = await tx.transfer.create({
          data: {
            idempotencyKey: input.idempotencyKey,
            fromAccountId: input.fromAccountId,
            toAccountId: isInternal ? input.toAccountId : null,
            externalAccount: isInternal ? null : input.externalAccount,
            amountCents: input.amountCents,
            type: input.type,
            status: initialStatus,
            externalId: isInternal ? null : `ext_${crypto.randomUUID()}`,
          },
        });

        // 4. Registra débito no extrato
        await tx.ledgerEntry.create({
          data: {
            accountId: input.fromAccountId,
            transferId: created.id,
            type: EntryType.DEBIT,
            amountCents: input.amountCents,
            description: isInternal
              ? `Transferência interna para ${input.toAccountId}`
              : `Transferência externa para ${input.externalAccount}`,
          },
        });

        // 5. Se interna, credita destino na mesma transação
        if (isInternal && input.toAccountId) {
          const credited = await tx.account.updateMany({
            where: { id: input.toAccountId },
            data: { balanceCents: { increment: input.amountCents } },
          });
          if (credited.count === 0) {
            throw new NotFoundException('Conta de destino não encontrada.');
          }

          await tx.ledgerEntry.create({
            data: {
              accountId: input.toAccountId,
              transferId: created.id,
              type: EntryType.CREDIT,
              amountCents: input.amountCents,
              description: `Transferência interna de ${input.fromAccountId}`,
            },
          });
        }

        return created;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const raced = await this.prisma.transfer.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (raced) return raced;
      }
      throw err;
    }

    // 6. Se externa, envia para o simulador do liquidante fora da transação do banco
    if (transfer.type === TransferType.EXTERNAL && transfer.externalId) {
      const liquidatorUrl = process.env.LIQUIDATOR_URL ?? 'http://localhost:3002';

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20_000);

        const res = await fetch(`${liquidatorUrl}/external-transfers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            externalId: transfer.externalId,
            amountCents: transfer.amountCents,
            externalAccount: transfer.externalAccount,
          }),
          signal: controller.signal,
        }).finally(() => clearTimeout(timeout));

        if (!res.ok) {
          await this.handleLiquidanteWebhook({
            eventId: `evt_sync_fail_${transfer.id}`,
            externalId: transfer.externalId,
            status: 'REJECTED',
            payload: { source: 'api-sync-failure', httpStatus: res.status },
          });
          const rejected = await this.prisma.transfer.findUnique({
            where: { id: transfer.id },
          });
          if (rejected) return rejected;
        }
      } catch {
        // Timeout (>20s) ou falha de rede: mantém PENDING para o webhook ou consulta posterior
      }
    }

    return transfer;
  }

  async handleLiquidanteWebhook(input: LiquidanteWebhookInput) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Garante que a transferência existe antes de registrar o eventId
      const transfer = await tx.transfer.findUnique({
        where: { externalId: input.externalId },
      });
      if (!transfer) {
        throw new NotFoundException('Transferência externa não encontrada.');
      }

      // 2. Idempotência do webhook
      try {
        await tx.webhookEvent.create({
          data: {
            eventId: input.eventId,
            externalId: input.externalId,
            status: input.status,
            payload: (input.payload ?? {}) as Prisma.InputJsonValue,
          },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          return { deduplicated: true, eventId: input.eventId };
        }
        throw err;
      }

      if (transfer.status !== TransferStatus.PENDING) {
        return {
          deduplicated: true,
          transferId: transfer.id,
          status: transfer.status,
        };
      }

      if (input.status === 'COMPLETED') {
        const updated = await tx.transfer.update({
          where: { id: transfer.id },
          data: { status: TransferStatus.COMPLETED },
        });
        return { deduplicated: false, transfer: updated };
      }

      // REJECTED -> estorna saldo + lança crédito no extrato
      await tx.account.update({
        where: { id: transfer.fromAccountId },
        data: { balanceCents: { increment: transfer.amountCents } },
      });

      await tx.ledgerEntry.create({
        data: {
          accountId: transfer.fromAccountId,
          transferId: transfer.id,
          type: EntryType.CREDIT,
          amountCents: transfer.amountCents,
          description: `Estorno de transferência externa rejeitada (${transfer.externalId})`,
        },
      });

      const updated = await tx.transfer.update({
        where: { id: transfer.id },
        data: { status: TransferStatus.REJECTED },
      });

      return { deduplicated: false, transfer: updated };
    });
  }

  async listAccounts() {
    return this.prisma.account.findMany({
      orderBy: { createdAt: 'asc' },
    });
  }

  async getStatement(accountId: string) {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      include: {
        entries: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!account) throw new NotFoundException('Conta não encontrada.');
    return account;
  }

  async getTransfer(id: string) {
    const transfer = await this.prisma.transfer.findUnique({
      where: { id },
    });
    if (!transfer) throw new NotFoundException('Transferência não encontrada.');
    return transfer;
  }
}