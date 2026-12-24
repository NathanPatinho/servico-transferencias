import { ConflictException } from '@nestjs/common';
import { Prisma, TransferStatus, TransferType } from '@prisma/client';
import { TransfersService } from './transfers.service';

type MockTx = {
  account: {
    findUnique: jest.Mock;
    updateMany: jest.Mock;
    update: jest.Mock;
  };
  ledgerEntry: {
    aggregate: jest.Mock;
    create: jest.Mock;
  };
  transfer: {
    create: jest.Mock;
    findUnique: jest.Mock;
    updateMany: jest.Mock;
  };
  webhookEvent: {
    create: jest.Mock;
  };
};

function createPrismaMock() {
  const tx: MockTx = {
    account: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
    ledgerEntry: {
      aggregate: jest.fn(),
      create: jest.fn(),
    },
    transfer: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    webhookEvent: {
      create: jest.fn(),
    },
  };

  const prisma = {
    transfer: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (client: MockTx) => Promise<unknown>) =>
      cb(tx),
    ),
  };

  return { prisma, tx };
}

function makeSerializationError() {
  return new Prisma.PrismaClientKnownRequestError('Serialization failure', {
    code: 'P2034',
    clientVersion: '6.0.0',
  });
}

function makeUniqueError() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '6.0.0',
  });
}

describe('TransfersService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-23T15:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('retorna transferência existente na idempotência sem abrir transação', async () => {
    const { prisma } = createPrismaMock();
    const existing = {
      id: 'tr_1',
      idempotencyKey: 'idem_1',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      externalAccount: null,
      amountCents: 10_000,
      type: TransferType.INTERNAL,
      status: TransferStatus.COMPLETED,
    };
    prisma.transfer.findUnique.mockResolvedValue(existing);

    const service = new TransfersService(prisma as never);
    const result = await service.createTransfer({
      idempotencyKey: 'idem_1',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      amountCents: 10_000,
      type: TransferType.INTERNAL,
    });

    expect(result).toEqual(existing);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lança ConflictException quando Idempotency-Key é reutilizada com payload diferente', async () => {
    const { prisma } = createPrismaMock();
    prisma.transfer.findUnique.mockResolvedValue({
      id: 'tr_1',
      idempotencyKey: 'idem_1',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      externalAccount: null,
      amountCents: 10_000,
      type: TransferType.INTERNAL,
      status: TransferStatus.COMPLETED,
    });

    const service = new TransfersService(prisma as never);

    await expect(
      service.createTransfer({
        idempotencyKey: 'idem_1',
        fromAccountId: 'acc_a',
        toAccountId: 'acc_b',
        amountCents: 20_000,
        type: TransferType.INTERNAL,
      }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lança ConflictException quando saldo é insuficiente', async () => {
    const { prisma, tx } = createPrismaMock();
    prisma.transfer.findUnique.mockResolvedValue(null);
    tx.account.findUnique.mockResolvedValue({ id: 'acc_a', balanceCents: 100 });
    tx.ledgerEntry.aggregate
      .mockResolvedValueOnce({ _sum: { amountCents: 0 } })
      .mockResolvedValueOnce({ _sum: { amountCents: 0 } });
    tx.account.updateMany.mockResolvedValue({ count: 0 });

    const service = new TransfersService(prisma as never);

    await expect(
      service.createTransfer({
        idempotencyKey: 'idem_low',
        fromAccountId: 'acc_a',
        toAccountId: 'acc_b',
        amountCents: 50_000,
        type: TransferType.INTERNAL,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('faz retry em conflito Serializable (P2034) e conclui transferência interna', async () => {
    const { prisma, tx } = createPrismaMock();
    prisma.transfer.findUnique.mockResolvedValue(null);

    const createdTransfer = {
      id: 'tr_retry',
      idempotencyKey: 'idem_retry',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      externalAccount: null,
      amountCents: 10_000,
      type: TransferType.INTERNAL,
      status: TransferStatus.COMPLETED,
      externalId: null,
    };

    let txCalls = 0;
    prisma.$transaction.mockImplementation(async (cb) => {
      txCalls += 1;
      if (txCalls === 1) {
        throw makeSerializationError();
      }
      return cb(tx);
    });

    tx.account.findUnique.mockResolvedValue({ id: 'acc_a', balanceCents: 100_000 });
    tx.ledgerEntry.aggregate
      .mockResolvedValueOnce({ _sum: { amountCents: 0 } })
      .mockResolvedValueOnce({ _sum: { amountCents: 0 } });
    tx.account.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    tx.transfer.create.mockResolvedValue(createdTransfer);
    tx.ledgerEntry.create.mockResolvedValue({});

    const service = new TransfersService(prisma as never);
    const result = await service.createTransfer({
      idempotencyKey: 'idem_retry',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      amountCents: 10_000,
      type: TransferType.INTERNAL,
    });

    expect(txCalls).toBe(2);
    expect(result).toEqual(createdTransfer);
  });

  it('mantém externa PENDING sem estornar quando liquidante retorna 503', async () => {
    const { prisma, tx } = createPrismaMock();
    prisma.transfer.findUnique.mockResolvedValue(null);

    const createdTransfer = {
      id: 'tr_ext_503',
      idempotencyKey: 'idem_503',
      fromAccountId: 'acc_a',
      toAccountId: null,
      externalAccount: '0001-12345-6',
      amountCents: 25_000,
      type: TransferType.EXTERNAL,
      status: TransferStatus.PENDING,
      externalId: 'ext_503',
    };

    tx.account.findUnique.mockResolvedValue({ id: 'acc_a', balanceCents: 100_000 });
    tx.ledgerEntry.aggregate
      .mockResolvedValueOnce({ _sum: { amountCents: 0 } })
      .mockResolvedValueOnce({ _sum: { amountCents: 0 } });
    tx.account.updateMany.mockResolvedValue({ count: 1 });
    tx.transfer.create.mockResolvedValue(createdTransfer);
    tx.ledgerEntry.create.mockResolvedValue({});

    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 503,
    } as Response);

    const service = new TransfersService(prisma as never);
    const result = await service.createTransfer({
      idempotencyKey: 'idem_503',
      fromAccountId: 'acc_a',
      externalAccount: '0001-12345-6',
      amountCents: 25_000,
      type: TransferType.EXTERNAL,
    });

    expect(result.status).toBe(TransferStatus.PENDING);
    expect(tx.account.update).not.toHaveBeenCalled();
  });

  it('deduplica webhook com eventId repetido', async () => {
    const { prisma, tx } = createPrismaMock();
    tx.transfer.findUnique.mockResolvedValue({
      id: 'tr_ext_1',
      externalId: 'ext_1',
      fromAccountId: 'acc_a',
      amountCents: 20_000,
      status: TransferStatus.COMPLETED,
    });
    tx.webhookEvent.create.mockRejectedValue(makeUniqueError());

    const service = new TransfersService(prisma as never);
    const result = await service.handleLiquidanteWebhook({
      eventId: 'evt_dup',
      externalId: 'ext_1',
      status: 'COMPLETED',
    });

    expect(result).toEqual({ deduplicated: true, eventId: 'evt_dup' });
    expect(tx.transfer.updateMany).not.toHaveBeenCalled();
  });

  it('estorna saldo e registra crédito apenas uma vez em REJECTED', async () => {
    const { prisma, tx } = createPrismaMock();
    const pendingTransfer = {
      id: 'tr_ext_2',
      externalId: 'ext_2',
      fromAccountId: 'acc_a',
      amountCents: 30_000,
      status: TransferStatus.PENDING,
    };
    const rejectedTransfer = {
      ...pendingTransfer,
      status: TransferStatus.REJECTED,
    };

    tx.transfer.findUnique
      .mockResolvedValueOnce(pendingTransfer)
      .mockResolvedValueOnce(rejectedTransfer);
    tx.webhookEvent.create.mockResolvedValue({});
    tx.transfer.updateMany.mockResolvedValue({ count: 1 });
    tx.account.update.mockResolvedValue({});
    tx.ledgerEntry.create.mockResolvedValue({});

    const service = new TransfersService(prisma as never);
    const result = await service.handleLiquidanteWebhook({
      eventId: 'evt_rej_1',
      externalId: 'ext_2',
      status: 'REJECTED',
    });

    expect(result).toEqual({ deduplicated: false, transfer: rejectedTransfer });
    expect(tx.account.update).toHaveBeenCalledTimes(1);
    expect(tx.account.update).toHaveBeenCalledWith({
      where: { id: 'acc_a' },
      data: { balanceCents: { increment: 30_000 } },
    });
    expect(tx.ledgerEntry.create).toHaveBeenCalledTimes(1);
  });

  it('não estorna novamente se transição condicional encontrar status já alterado', async () => {
    const { prisma, tx } = createPrismaMock();
    tx.transfer.findUnique.mockResolvedValue({
      id: 'tr_ext_3',
      externalId: 'ext_3',
      fromAccountId: 'acc_a',
      amountCents: 30_000,
      status: TransferStatus.COMPLETED,
    });
    tx.webhookEvent.create.mockResolvedValue({});
    tx.transfer.updateMany.mockResolvedValue({ count: 0 });

    const service = new TransfersService(prisma as never);
    const result = await service.handleLiquidanteWebhook({
      eventId: 'evt_race_1',
      externalId: 'ext_3',
      status: 'REJECTED',
    });

    expect(result).toEqual({
      deduplicated: true,
      transferId: 'tr_ext_3',
      message: 'Transferência já processada.',
    });
    expect(tx.account.update).not.toHaveBeenCalled();
    expect(tx.ledgerEntry.create).not.toHaveBeenCalled();
  });
});