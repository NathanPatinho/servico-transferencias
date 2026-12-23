const BRT_TZ = 'America/Sao_Paulo';

export const LIMITS_CENTS = {
  perTransfer: 500_000,     // R$ 5.000,00
  dailyPerAccount: 2_000_000, // R$ 20.000,00
  nightPerTransfer: 100_000,  // R$ 1.000,00 (20h às 06h BRT)
};

export function getBrtHour(date = new Date()): number {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: BRT_TZ,
    hour: '2-digit',
    hour12: false,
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
  // BRT é UTC-3 (sem horário de verão vigente)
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
    throw new Error('Limite excedido: máximo de R$ 5.000,00 por transferência.');
  }

  const hour = getBrtHour(now);
  const isNightWindow = hour >= 20 || hour < 6;
  if (isNightWindow && amountCents > LIMITS_CENTS.nightPerTransfer) {
    throw new Error('Limite noturno (20h–06h BRT): máximo de R$ 1.000,00 por transferência.');
  }

  if (dailySpentCents + amountCents > LIMITS_CENTS.dailyPerAccount) {
    throw new Error('Limite diário excedido: máximo de R$ 20.000,00 por conta.');
  }
}
