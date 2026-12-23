"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyHmacSignature = verifyHmacSignature;
const node_crypto_1 = __importDefault(require("node:crypto"));
function verifyHmacSignature(params) {
    const { secret, timestampHeader, signatureHeader, rawBody, maxAgeSeconds = 300, } = params;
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
    const expectedHex = node_crypto_1.default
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
    return node_crypto_1.default.timingSafeEqual(expectedBuf, actualBuf);
}
//# sourceMappingURL=hmac.util.js.map