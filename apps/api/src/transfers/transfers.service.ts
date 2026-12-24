import crypto from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntryType, Prisma, TransferStatus, TransferType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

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

const MAX_SERIALIZABLE_RETRIES = 3;

function isSerializationConflict(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2034'
  );
}

async function runWithSerializableRetry<T>(
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      if (isSerializationConflict(err) && attempt < MAX_SERIALIZABLE_RETRIES) {
        continue;
      }

      if (isSerializationConflict(err)) {
        throw new ConflictException(
          'Conflito de concorrência ao processar transferência. Tente novamente.',
        );
      }

      throw err;
    }
  }
}

@Injectable()
export class TransfersService {
  constructor(private readonly prisma: PrismaService) {}

  async createTransfer(input: CreateTransferInput) {
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException(
        'amountCents deve ser um inteiro seguro positivo.',
      );
    }

    const existing = await this.prisma.transfer.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      this.assertSameIdempotencyPayload(existing, input);
      return existing;
    }

    if (input.type === TransferType.INTERNAL && !input.toAccountId) {
      throw new BadRequestException('toAccountId é obrigatório para INTERNAL.');
    }
    if (input.type === TransferType.EXTERNAL && !input.externalAccount) {
      throw new BadRequestException(
        'externalAccount é obrigatório para EXTERNAL.',
      );
    }
    if (
      input.type === TransferType.INTERNAL &&
      input.fromAccountId === input.toAccountId
    ) {
      throw new BadRequestException(
        'Conta de origem e destino devem ser diferentes.',
      );
    }

    const transfer = await runWithSerializableRetry(async () => {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const sender = await tx.account.findUnique({
              where: { id: input.fromAccountId },
            });
            if (!sender) {
              throw new NotFoundException('Conta de origem não encontrada.');
            }

            // 1. Limites no fuso de Brasília (antes de debitar), abatendo estornos do dia
            const now = new Date();
            const { start, end } = getBrtDayRangeUtc(now);
            const [dailyDebits, dailyRefunds] = await Promise.all([
              tx.ledgerEntry.aggregate({
                where: {
                  accountId: input.fromAccountId,
                  type: EntryType.DEBIT,
                  createdAt: { gte: start, lte: end },
                },
                _sum: { amountCents: true },
              }),
              tx.ledgerEntry.aggregate({
                where: {
                  accountId: input.fromAccountId,
                  type: EntryType.CREDIT,
                  createdAt: { gte: start, lte: end },
                  transfer: { status: TransferStatus.REJECTED },
                },
                _sum: { amountCents: true },
              }),
            ]);

            const dailySpentCents = Math.max(
              0,
              (dailyDebits._sum.amountCents ?? 0) -
                (dailyRefunds._sum.amountCents ?? 0),
            );

            try {
              validateTransferLimits({
                amountCents: input.amountCents,
                dailySpentCents,
                now,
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
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          },
        );
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const raced = await this.prisma.transfer.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
          });
          if (raced) {
            this.assertSameIdempotencyPayload(raced, input);
            return raced;
          }
        }
        throw err;
      }
    });

    // 6. Se externa, envia para o simulador do liquidante fora da transação do banco
    if (transfer.type === TransferType.EXTERNAL && transfer.externalId) {
      const liquidatorUrl =
        process.env.LIQUIDATOR_URL ?? 'http://localhost:3002';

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
          // O simulador pode retornar 503 em parte dos pedidos e ainda processar.
          // Mantém PENDING para que o webhook assinado defina o estado final.
          return transfer;
        }
      } catch {
        // Timeout (>20s) ou falha de rede: mantém PENDING para o webhook ou consulta posterior
      }
    }

    return transfer;
  }

  async handleLiquidanteWebhook(input: LiquidanteWebhookInput) {
    return runWithSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          // 1. Garante que a transferência existe antes de registrar o eventId
          const transfer = await tx.transfer.findUnique({
            where: { externalId: input.externalId },
          });
          if (!transfer) {
            throw new NotFoundException('Transferência externa não encontrada.');
          }

          // 2. Idempotência do webhook dentro da mesma transação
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

          // 3. Transição condicional apenas se ainda estiver PENDING
          const nextStatus =
            input.status === 'COMPLETED'
              ? TransferStatus.COMPLETED
              : TransferStatus.REJECTED;

          const transition = await tx.transfer.updateMany({
            where: {
              id: transfer.id,
              status: TransferStatus.PENDING,
            },
            data: {
              status: nextStatus,
            },
          });

          if (transition.count === 0) {
            return {
              deduplicated: true,
              transferId: transfer.id,
              message: 'Transferência já processada.',
            };
          }

          if (input.status === 'REJECTED') {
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
          }

          const updated = await tx.transfer.findUnique({
            where: { id: transfer.id },
          });

          return { deduplicated: false, transfer: updated };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        },
      ),
    );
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

  private assertSameIdempotencyPayload(
    existing: {
      fromAccountId: string;
      toAccountId: string | null;
      externalAccount: string | null;
      amountCents: number;
      type: TransferType;
    },
    input: CreateTransferInput,
  ) {
    const samePayload =
      existing.fromAccountId === input.fromAccountId &&
      (existing.toAccountId ?? null) === (input.toAccountId ?? null) &&
      (existing.externalAccount ?? null) === (input.externalAccount ?? null) &&
      existing.amountCents === input.amountCents &&
      existing.type === input.type;

    if (!samePayload) {
      throw new ConflictException(
        'Idempotency-Key já utilizada com payload diferente.',
      );
    }
  }
}

const BRT_TZ = 'America/Sao_Paulo';

export const LIMITS_CENTS = {
  perTransfer: 500_000, // R$ 5.000,00
  dailyPerAccount: 2_000_000, // R$ 20.000,00
  nightPerTransfer: 100_000, // R$ 1.000,00 (20h às 06h BRT)
};

export function getBrtHour(date = new Date()): number {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: BRT_TZ,
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return Number(hourStr);
}

export function getBrtDayRangeUtc(date = new Date()): { start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const start = new Date(`${parts}T00:00:00.000-03:00`);
  const end = new Date(`${parts}T23:59:59.999-03:00`);
  return { start, end };
}

export function validateTransferLimits(params: {
  amountCents: number;
  dailySpentCents: number;
  now?: Date;
}) {
  const { amountCents, dailySpentCents, now = new Date() } = params;

  if (amountCents <= 0) {
    throw new Error('Valor da transferência deve ser maior que zero.');
  }
  if (amountCents > LIMITS_CENTS.perTransfer) {
    throw new Error(
      'Limite excedido: máximo de R$ 5.000,00 por transferência.',
    );
  }

  const hour = getBrtHour(now);
  const isNightWindow = hour >= 20 || hour < 6;
  if (isNightWindow && amountCents > LIMITS_CENTS.nightPerTransfer) {
    throw new Error(
      'Limite noturno (20h–06h BRT): máximo de R$ 1.000,00 por transferência.',
    );
  }

  if (dailySpentCents + amountCents > LIMITS_CENTS.dailyPerAccount) {
    throw new Error(
      'Limite diário excedido: máximo de R$ 20.000,00 por conta.',
    );
  }
}