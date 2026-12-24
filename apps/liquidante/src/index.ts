import crypto from 'node:crypto';

type ExternalStatus = 'PENDING' | 'COMPLETED' | 'REJECTED';

type ExternalTransferRecord = {
  externalId: string;
  amountCents: number;
  externalAccount: string;
  status: ExternalStatus;
  createdAt: string;
};

function requireWebhookSecret(): string {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) {
    throw new Error('WEBHOOK_SECRET não configurado.');
  }
  return secret;
}

const PORT = Number(process.env.PORT ?? 3002);
const WEBHOOK_URL =
  process.env.WEBHOOK_URL ?? 'http://localhost:3001/webhooks/liquidante';
const WEBHOOK_SECRET = requireWebhookSecret();
const CHAOS_ERROR_RATE = Number(process.env.CHAOS_ERROR_RATE ?? 0.1);
const CHAOS_SLOW_RATE = Number(process.env.CHAOS_SLOW_RATE ?? 0.05);
const CHAOS_MAX_DELAY_MS = Number(process.env.CHAOS_MAX_DELAY_MS ?? 2000);

const WEBHOOK_MIN_DELAY_MS = Number(process.env.WEBHOOK_MIN_DELAY_MS ?? 1000);
const WEBHOOK_MAX_DELAY_MS = Number(process.env.WEBHOOK_MAX_DELAY_MS ?? 30000);
const WEBHOOK_DUP_RATE = Number(process.env.WEBHOOK_DUP_RATE ?? 0.2);

const records = new Map<string, ExternalTransferRecord>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const randBetween = (min: number, max: number) =>
  Math.floor(min + Math.random() * (max - min + 1));

function signPayload(rawBody: string, timestampSec: number) {
  const sig = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `sha256=${sig}`;
}

async function sendWebhook(payload: {
  eventId: string;
  externalId: string;
  status: 'COMPLETED' | 'REJECTED';
}) {
  const rawBody = JSON.stringify({
    ...payload,
    payload: { source: 'liquidante-simulator' },
  });
  const ts = Math.floor(Date.now() / 1000);
  const signature = signPayload(rawBody, ts);

  try {
    await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-timestamp': String(ts),
        'x-signature-256': signature,
      },
      body: rawBody,
    });
  } catch (err) {
    console.error('[liquidante] falha ao enviar webhook:', err);
  }
}

function scheduleWebhooks(record: ExternalTransferRecord) {
  const finalStatus: 'COMPLETED' | 'REJECTED' =
    Math.random() < 0.7 ? 'COMPLETED' : 'REJECTED';

  const delay1 = randBetween(WEBHOOK_MIN_DELAY_MS, WEBHOOK_MAX_DELAY_MS);
  const eventId1 = `evt_${crypto.randomUUID()}`;

  setTimeout(async () => {
    record.status = finalStatus;
    await sendWebhook({
      eventId: eventId1,
      externalId: record.externalId,
      status: finalStatus,
    });
  }, delay1);

  if (Math.random() < WEBHOOK_DUP_RATE) {
    const delay2 = randBetween(WEBHOOK_MIN_DELAY_MS, WEBHOOK_MAX_DELAY_MS);
    setTimeout(async () => {
      await sendWebhook({
        eventId: eventId1,
        externalId: record.externalId,
        status: finalStatus,
      });
    }, delay2);
  }
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true });
    }

    if (req.method === 'GET' && url.pathname.startsWith('/external-transfers/')) {
      const externalId = url.pathname.split('/').pop() ?? '';
      const rec = records.get(externalId);
      if (!rec) {
        return Response.json({ message: 'Não encontrado' }, { status: 404 });
      }
      return Response.json(rec);
    }

    if (req.method === 'POST' && url.pathname === '/external-transfers') {
      if (Math.random() < CHAOS_ERROR_RATE) {
        return Response.json(
          { message: 'Liquidante indisponível (caos 503)' },
          { status: 503 },
        );
      }

      const isSlow = Math.random() < CHAOS_SLOW_RATE;
      const delay = isSlow
        ? randBetween(10500, 14000)
        : randBetween(0, CHAOS_MAX_DELAY_MS);
      await sleep(delay);

      const body = (await req.json()) as {
        externalId?: string;
        amountCents: number;
        externalAccount: string;
      };

      const externalId = body.externalId ?? `ext_${crypto.randomUUID()}`;
      const record: ExternalTransferRecord = {
        externalId,
        amountCents: body.amountCents,
        externalAccount: body.externalAccount,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
      };

      records.set(externalId, record);
      scheduleWebhooks(record);

      return Response.json(record, { status: 201 });
    }

    return Response.json({ message: 'Not found' }, { status: 404 });
  },
});

console.log(`[liquidante] rodando em http://localhost:${PORT}`);