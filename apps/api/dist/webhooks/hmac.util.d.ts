export declare function verifyHmacSignature(params: {
    secret: string;
    timestampHeader?: string;
    signatureHeader?: string;
    rawBody?: Buffer | string;
    maxAgeSeconds?: number;
}): boolean;
