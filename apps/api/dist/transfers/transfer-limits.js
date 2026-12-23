"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LIMITS_CENTS = void 0;
exports.getBrtHour = getBrtHour;
exports.getBrtDayRangeUtc = getBrtDayRangeUtc;
exports.validateTransferLimits = validateTransferLimits;
const BRT_TZ = 'America/Sao_Paulo';
exports.LIMITS_CENTS = {
    perTransfer: 500_000,
    dailyPerAccount: 2_000_000,
    nightPerTransfer: 100_000,
};
function getBrtHour(date = new Date()) {
    const hourStr = new Intl.DateTimeFormat('en-US', {
        timeZone: BRT_TZ,
        hour: '2-digit',
        hour12: false,
    }).format(date);
    return Number(hourStr);
}
function getBrtDayRangeUtc(date = new Date()) {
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
function validateTransferLimits(params) {
    const { amountCents, dailySpentCents, now = new Date() } = params;
    if (amountCents <= 0) {
        throw new Error('Valor da transferência deve ser maior que zero.');
    }
    if (amountCents > exports.LIMITS_CENTS.perTransfer) {
        throw new Error('Limite excedido: máximo de R$ 5.000,00 por transferência.');
    }
    const hour = getBrtHour(now);
    const isNightWindow = hour >= 20 || hour < 6;
    if (isNightWindow && amountCents > exports.LIMITS_CENTS.nightPerTransfer) {
        throw new Error('Limite noturno (20h–06h BRT): máximo de R$ 1.000,00 por transferência.');
    }
    if (dailySpentCents + amountCents > exports.LIMITS_CENTS.dailyPerAccount) {
        throw new Error('Limite diário excedido: máximo de R$ 20.000,00 por conta.');
    }
}
//# sourceMappingURL=transfer-limits.js.map