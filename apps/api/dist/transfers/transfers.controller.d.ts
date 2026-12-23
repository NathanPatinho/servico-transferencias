import type { RawBodyRequest } from '@nestjs/common';
import { TransferType } from '@prisma/client';
import type { Request } from 'express';
import { TransfersService } from './transfers.service';
export declare class TransfersController {
    private readonly transfersService;
    constructor(transfersService: TransfersService);
    listAccounts(): Promise<{
        id: string;
        createdAt: Date;
        ownerName: string;
        email: string;
        balanceCents: number;
    }[]>;
    getStatement(id: string): Promise<{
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
    createTransfer(idempotencyKey: string | undefined, body: {
        fromAccountId: string;
        toAccountId?: string;
        externalAccount?: string;
        amountCents: number;
        type: TransferType;
    }): Promise<{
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
    webhookLiquidante(req: RawBodyRequest<Request>, timestampHeader: string | undefined, signatureHeader: string | undefined, body: {
        eventId: string;
        externalId: string;
        status: 'COMPLETED' | 'REJECTED';
        payload?: Record<string, unknown>;
    }): Promise<{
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
}
