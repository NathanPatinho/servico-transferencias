import { LIMITS_CENTS, validateTransferLimits } from './transfer-limits';

describe('validateTransferLimits', () => {
  it('rejeita transferência acima de R$ 5.000,00', () => {
    expect(() =>
      validateTransferLimits({
        amountCents: LIMITS_CENTS.perTransfer + 1,
        dailySpentCents: 0,
        now: new Date('2026-12-23T15:00:00.000Z'), // 12:00 BRT
      }),
    ).toThrow(/5\.000,00/);
  });

  it('rejeita transferência acima de R$ 1.000,00 na janela noturna (20h–06h BRT)', () => {
    expect(() =>
      validateTransferLimits({
        amountCents: 150_000,
        dailySpentCents: 0,
        now: new Date('2026-12-24T01:00:00.000Z'), // 22:00 BRT
      }),
    ).toThrow(/20h–06h/);
  });

  it('permite R$ 1.000,00 exatos na janela noturna BRT', () => {
    expect(() =>
      validateTransferLimits({
        amountCents: LIMITS_CENTS.nightPerTransfer,
        dailySpentCents: 0,
        now: new Date('2026-12-24T01:00:00.000Z'),
      }),
    ).not.toThrow();
  });

  it('rejeita quando soma diária ultrapassa R$ 20.000,00', () => {
    expect(() =>
      validateTransferLimits({
        amountCents: 200_000,
        dailySpentCents: 1_900_000,
        now: new Date('2026-12-23T15:00:00.000Z'),
      }),
    ).toThrow(/20\.000,00/);
  });
});