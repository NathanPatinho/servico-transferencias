import crypto from 'node:crypto';
import { verifyHmacSignature } from './hmac.util';

describe('verifyHmacSignature', () => {
  const secret = 'test-secret';
  const rawBody = JSON.stringify({ eventId: 'evt_1', status: 'COMPLETED' });

  it('aceita assinatura HMAC-SHA256 válida dentro da janela', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = crypto
      .createHmac('sha256', secret)
      .update(`${ts}.${rawBody}`)
      .digest('hex');

    expect(
      verifyHmacSignature({
        secret,
        timestampHeader: ts,
        signatureHeader: `sha256=${sig}`,
        rawBody,
      }),
    ).toBe(true);
  });

  it('rejeita assinatura adulterada', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    expect(
      verifyHmacSignature({
        secret,
        timestampHeader: ts,
        signatureHeader: 'sha256=deadbeef',
        rawBody,
      }),
    ).toBe(false);
  });

  it('rejeita timestamp expirado', () => {
    const oldTs = String(Math.floor(Date.now() / 1000) - 600);
    const sig = crypto
      .createHmac('sha256', secret)
      .update(`${oldTs}.${rawBody}`)
      .digest('hex');

    expect(
      verifyHmacSignature({
        secret,
        timestampHeader: oldTs,
        signatureHeader: `sha256=${sig}`,
        rawBody,
      }),
    ).toBe(false);
  });
});