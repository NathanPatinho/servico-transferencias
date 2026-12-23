import { TransferType } from '@prisma/client';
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
export declare class TransfersService {
    private readonly prisma;
    constructor(prisma: PrismaService);
    createTransfer(input: CreateTransferInput): Promise<{
        amountCents: number;
        id: string;
        idempotencyKey: string;
        externalId: string | null;
        fromAccountId: string;
        toAccountId: string | null;
        externalAccount: string | null;
        type: import("@prisma/client").$Enums.TransferType;
        status: import("@prisma/client").$Enums.TransferStatus;
        createdAt: Date;
        updatedAt: Date;
    }>;
    handleLiquidanteWebhook(input: LiquidanteWebhookInput): Promise<{
        deduplicated: boolean;
        eventId: string;
        transferId?: undefined;
        status?: undefined;
        transfer?: undefined;
    } | {
        deduplicated: boolean;
        transferId: string;
        status: "COMPLETED" | "REJECTED";
        eventId?: undefined;
        transfer?: undefined;
    } | {
        deduplicated: boolean;
        transfer: {
            amountCents: number;
            id: string;
            idempotencyKey: string;
            externalId: string | null;
            fromAccountId: string;
            toAccountId: string | null;
            externalAccount: string | null;
            type: import("@prisma/client").$Enums.TransferType;
            status: import("@prisma/client").$Enums.TransferStatus;
            createdAt: Date;
            updatedAt: Date;
        };
        eventId?: undefined;
        transferId?: undefined;
        status?: undefined;
    }>;
    listAccounts(): Promise<{
        id: string;
        createdAt: Date;
        ownerName: string;
        email: string;
        balanceCents: number;
    }[]>;
    getStatement(accountId: string): Promise<{
        entries: {
            amountCents: number;
            id: string;
            type: import("@prisma/client").$Enums.EntryType;
            createdAt: Date;
            transferId: string | null;
            accountId: string;
            description: string;
        }[];
    } & {
        id: string;
        createdAt: Date;
        ownerName: string;
        email: string;
        balanceCents: number;
    }>;
    getTransfer(id: string): Promise<{
        amountCents: number;
        id: string;
        idempotencyKey: string;
        externalId: string | null;
        fromAccountId: string;
        toAccountId: string | null;
        externalAccount: string | null;
        type: import("@prisma/client").$Enums.TransferType;
        status: import("@prisma/client").$Enums.TransferStatus;
        createdAt: Date;
        updatedAt: Date;
    }>;
}
