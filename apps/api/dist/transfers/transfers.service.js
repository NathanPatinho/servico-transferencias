"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TransfersService = void 0;
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../prisma/prisma.service");
const transfer_limits_1 = require("./transfer-limits");
let TransfersService = class TransfersService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async createTransfer(input) {
        if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
            throw new common_1.BadRequestException('amountCents deve ser um inteiro positivo.');
        }
        const existing = await this.prisma.transfer.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
        });
        if (existing) {
            return existing;
        }
        if (input.type === client_1.TransferType.INTERNAL && !input.toAccountId) {
            throw new common_1.BadRequestException('toAccountId é obrigatório para INTERNAL.');
        }
        if (input.type === client_1.TransferType.EXTERNAL && !input.externalAccount) {
            throw new common_1.BadRequestException('externalAccount é obrigatório para EXTERNAL.');
        }
        if (input.type === client_1.TransferType.INTERNAL &&
            input.fromAccountId === input.toAccountId) {
            throw new common_1.BadRequestException('Conta de origem e destino devem ser diferentes.');
        }
        let transfer;
        try {
            transfer = await this.prisma.$transaction(async (tx) => {
                const sender = await tx.account.findUnique({
                    where: { id: input.fromAccountId },
                });
                if (!sender) {
                    throw new common_1.NotFoundException('Conta de origem não encontrada.');
                }
                const { start, end } = (0, transfer_limits_1.getBrtDayRangeUtc)();
                const dailyDebits = await tx.ledgerEntry.aggregate({
                    where: {
                        accountId: input.fromAccountId,
                        type: client_1.EntryType.DEBIT,
                        createdAt: { gte: start, lte: end },
                    },
                    _sum: { amountCents: true },
                });
                try {
                    (0, transfer_limits_1.validateTransferLimits)({
                        amountCents: input.amountCents,
                        dailySpentCents: dailyDebits._sum.amountCents ?? 0,
                    });
                }
                catch (err) {
                    throw new common_1.BadRequestException(err.message);
                }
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
                    throw new common_1.ConflictException('Saldo insuficiente.');
                }
                const isInternal = input.type === client_1.TransferType.INTERNAL;
                const initialStatus = isInternal
                    ? client_1.TransferStatus.COMPLETED
                    : client_1.TransferStatus.PENDING;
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
                await tx.ledgerEntry.create({
                    data: {
                        accountId: input.fromAccountId,
                        transferId: created.id,
                        type: client_1.EntryType.DEBIT,
                        amountCents: input.amountCents,
                        description: isInternal
                            ? `Transferência interna para ${input.toAccountId}`
                            : `Transferência externa para ${input.externalAccount}`,
                    },
                });
                if (isInternal && input.toAccountId) {
                    const credited = await tx.account.updateMany({
                        where: { id: input.toAccountId },
                        data: { balanceCents: { increment: input.amountCents } },
                    });
                    if (credited.count === 0) {
                        throw new common_1.NotFoundException('Conta de destino não encontrada.');
                    }
                    await tx.ledgerEntry.create({
                        data: {
                            accountId: input.toAccountId,
                            transferId: created.id,
                            type: client_1.EntryType.CREDIT,
                            amountCents: input.amountCents,
                            description: `Transferência interna de ${input.fromAccountId}`,
                        },
                    });
                }
                return created;
            });
        }
        catch (err) {
            if (err instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                err.code === 'P2002') {
                const raced = await this.prisma.transfer.findUnique({
                    where: { idempotencyKey: input.idempotencyKey },
                });
                if (raced)
                    return raced;
            }
            throw err;
        }
        if (transfer.type === client_1.TransferType.EXTERNAL && transfer.externalId) {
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
                    if (rejected)
                        return rejected;
                }
            }
            catch {
            }
        }
        return transfer;
    }
    async handleLiquidanteWebhook(input) {
        return this.prisma.$transaction(async (tx) => {
            const transfer = await tx.transfer.findUnique({
                where: { externalId: input.externalId },
            });
            if (!transfer) {
                throw new common_1.NotFoundException('Transferência externa não encontrada.');
            }
            try {
                await tx.webhookEvent.create({
                    data: {
                        eventId: input.eventId,
                        externalId: input.externalId,
                        status: input.status,
                        payload: (input.payload ?? {}),
                    },
                });
            }
            catch (err) {
                if (err instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                    err.code === 'P2002') {
                    return { deduplicated: true, eventId: input.eventId };
                }
                throw err;
            }
            if (transfer.status !== client_1.TransferStatus.PENDING) {
                return {
                    deduplicated: true,
                    transferId: transfer.id,
                    status: transfer.status,
                };
            }
            if (input.status === 'COMPLETED') {
                const updated = await tx.transfer.update({
                    where: { id: transfer.id },
                    data: { status: client_1.TransferStatus.COMPLETED },
                });
                return { deduplicated: false, transfer: updated };
            }
            await tx.account.update({
                where: { id: transfer.fromAccountId },
                data: { balanceCents: { increment: transfer.amountCents } },
            });
            await tx.ledgerEntry.create({
                data: {
                    accountId: transfer.fromAccountId,
                    transferId: transfer.id,
                    type: client_1.EntryType.CREDIT,
                    amountCents: transfer.amountCents,
                    description: `Estorno de transferência externa rejeitada (${transfer.externalId})`,
                },
            });
            const updated = await tx.transfer.update({
                where: { id: transfer.id },
                data: { status: client_1.TransferStatus.REJECTED },
            });
            return { deduplicated: false, transfer: updated };
        });
    }
    async listAccounts() {
        return this.prisma.account.findMany({
            orderBy: { createdAt: 'asc' },
        });
    }
    async getStatement(accountId) {
        const account = await this.prisma.account.findUnique({
            where: { id: accountId },
            include: {
                entries: { orderBy: { createdAt: 'desc' } },
            },
        });
        if (!account)
            throw new common_1.NotFoundException('Conta não encontrada.');
        return account;
    }
    async getTransfer(id) {
        const transfer = await this.prisma.transfer.findUnique({
            where: { id },
        });
        if (!transfer)
            throw new common_1.NotFoundException('Transferência não encontrada.');
        return transfer;
    }
};
exports.TransfersService = TransfersService;
exports.TransfersService = TransfersService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], TransfersService);
//# sourceMappingURL=transfers.service.js.map