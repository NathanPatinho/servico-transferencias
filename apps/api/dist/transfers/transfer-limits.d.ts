export declare const LIMITS_CENTS: {
    perTransfer: number;
    dailyPerAccount: number;
    nightPerTransfer: number;
};
export declare function getBrtHour(date?: Date): number;
export declare function getBrtDayRangeUtc(date?: Date): {
    start: Date;
    end: Date;
};
export declare function validateTransferLimits(params: {
    amountCents: number;
    dailySpentCents: number;
    now?: Date;
}): void;
