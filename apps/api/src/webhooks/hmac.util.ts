import crypto from 'node:crypto';

export function verifyHmacSignature(params: {
  secret: string;
  timestampHeader?: string;
  signatureHeader?: string;
  rawBody?: Buffer | string;
  maxAgeSeconds?: number;
}): boolean {
  const {
    secret,
    timestampHeader,
    signatureHeader,
    rawBody,
    maxAgeSeconds = 300,
  } = params;

  if (!secret || !timestampHeader || !signatureHeader || !rawBody) {
    return false;
  }

  const timestampSec = Number(timestampHeader);
  if (!Number.isFinite(timestampSec)) {
    return false;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestampSec) > maxAgeSeconds) {
    return false;
  }

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${timestampHeader}.${bodyStr}`)
    .digest('hex');

  const normalizedSig = signatureHeader.startsWith('sha256=')
    ? signatureHeader.slice(7)
    : signatureHeader;

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const actualBuf = Buffer.from(normalizedSig, 'utf8');

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}