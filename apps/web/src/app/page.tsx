'use client';

import { useEffect, useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

type Account = {
  id: string;
  ownerName: string;
  email: string;
  balanceCents: number;
};

type LedgerEntry = {
  id: string;
  type: 'DEBIT' | 'CREDIT';
  amountCents: number;
  description: string;
  createdAt: string;
};

type AccountStatement = Account & {
  entries: LedgerEntry[];
};

type StatusTone = 'info' | 'success' | 'error';

function formatBRL(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function makeKey(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function parseReaisToCents(raw: string): number | null {
  const normalized = raw.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const [wholePart, fracPart = ''] = normalized.split('.');
  const cents = Number(wholePart) * 100 + Number(fracPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return null;
  }
  return cents;
}

async function readJsonSafely<T>(res: Response): Promise<T | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '9px 11px',
  borderRadius: 8,
  border: '1px solid #334155',
  background: '#0f172a',
  color: '#f8fafc',
  fontSize: 14,
};

const cardStyle: React.CSSProperties = {
  background: '#111827',
  border: '1px solid #1f2937',
  borderRadius: 12,
  padding: 18,
  boxSizing: 'border-box',
};

const bannerStyles: Record<StatusTone, React.CSSProperties> = {
  info: {
    background: '#172554',
    border: '1px solid #1d4ed8',
    color: '#dbeafe',
  },
  success: {
    background: '#064e3b',
    border: '1px solid #059669',
    color: '#d1fae5',
  },
  error: {
    background: '#450a0a',
    border: '1px solid #dc2626',
    color: '#fecaca',
  },
};

export default function HomePage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [statement, setStatement] = useState<AccountStatement | null>(null);
  const [loadedAccountsSeq, setLoadedAccountsSeq] = useState<number>(-1);
  const [loadedStatementKey, setLoadedStatementKey] = useState<string>('');

  const [statusMsg, setStatusMsg] = useState<string>('');
  const [statusTone, setStatusTone] = useState<StatusTone>('info');
  const [refreshSeq, setRefreshSeq] = useState(0);

  const [isSubmittingTransfer, setIsSubmittingTransfer] = useState(false);
  const [isSubmittingWebhook, setIsSubmittingWebhook] = useState(false);

  const [type, setType] = useState<'INTERNAL' | 'EXTERNAL'>('INTERNAL');
  const [toAccountId, setToAccountId] = useState<string>('');
  const [externalAccount, setExternalAccount] = useState('Banco X - Ag 0001 CC 12345-6');
  const [amountReais, setAmountReais] = useState('50.00');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const [webhookExternalId, setWebhookExternalId] = useState('');
  const [webhookEventId, setWebhookEventId] = useState('');
  const [webhookStatus, setWebhookStatus] = useState<'COMPLETED' | 'REJECTED'>('REJECTED');

  function setBanner(tone: StatusTone, message: string) {
    setStatusTone(tone);
    setStatusMsg(message);
  }

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${API_URL}/accounts`, { signal: controller.signal })
      .then(async (res) => {
        const data = await readJsonSafely<Account[] | { message?: string }>(res);
        if (!res.ok || !Array.isArray(data)) {
          const msg =
            data && !Array.isArray(data) && data.message
              ? data.message
              : `Falha ao carregar contas (${res.status}).`;
          throw new Error(msg);
        }
        if (controller.signal.aborted) return;
        setAccounts(data);
        if (data.length > 0) {
          setSelectedId((prev) => prev || data[0].id);
          if (data.length > 1) {
            setToAccountId((prev) => prev || data[1].id);
          }
        }
        setLoadedAccountsSeq(refreshSeq);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Erro de rede ao carregar contas.';
        setBanner('error', msg);
        setLoadedAccountsSeq(refreshSeq);
      });

    return () => controller.abort();
  }, [refreshSeq]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const requestKey = `${selectedId}:${refreshSeq}`;

    fetch(`${API_URL}/accounts/${selectedId}/statement`, { signal: controller.signal })
      .then(async (res) => {
        const data = await readJsonSafely<AccountStatement | { message?: string }>(res);
        if (!res.ok || !data || !('entries' in data)) {
          const msg =
            data && 'message' in data && data.message
              ? data.message
              : `Falha ao carregar extrato (${res.status}).`;
          throw new Error(msg);
        }
        if (controller.signal.aborted) return;
        setStatement(data);
        setLoadedStatementKey(requestKey);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : 'Erro de rede ao carregar extrato.';
        setBanner('error', msg);
        setLoadedStatementKey(requestKey);
      });

    return () => controller.abort();
  }, [selectedId, refreshSeq]);

  const isLoadingAccounts = loadedAccountsSeq !== refreshSeq && accounts.length === 0;
  const activeStatement = selectedId ? statement : null;
  const isLoadingStatement =
    Boolean(selectedId) &&
    loadedStatementKey !== `${selectedId}:${refreshSeq}` &&
    activeStatement === null;

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmittingTransfer) return;

    if (!selectedId) {
      setBanner('error', 'Selecione uma conta de origem.');
      return;
    }

    const amountCents = parseReaisToCents(amountReais);
    if (amountCents === null) {
      setBanner('error', 'Informe um valor válido maior que zero (ex.: 50.00 ou 50,00).');
      return;
    }

    if (type === 'INTERNAL') {
      if (!toAccountId) {
        setBanner('error', 'Selecione uma conta de destino.');
        return;
      }
      if (toAccountId === selectedId) {
        setBanner('error', 'Conta de origem e destino devem ser diferentes.');
        return;
      }
    } else if (!externalAccount.trim()) {
      setBanner('error', 'Informe a conta externa.');
      return;
    }

    setIsSubmittingTransfer(true);
    setBanner('info', 'A enviar transferência...');

    const effectiveKey = idempotencyKey.trim() || makeKey('web');

    try {
      const res = await fetch(`${API_URL}/transfers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': effectiveKey,
        },
        body: JSON.stringify({
          fromAccountId: selectedId,
          toAccountId: type === 'INTERNAL' ? toAccountId : undefined,
          externalAccount: type === 'EXTERNAL' ? externalAccount.trim() : undefined,
          amountCents,
          type,
        }),
      });

      const data = await readJsonSafely<{
        id?: string;
        status?: string;
        externalId?: string;
        message?: string | string[];
      }>(res);

      if (!res.ok || !data?.id) {
        const msg = Array.isArray(data?.message)
          ? data.message.join(', ')
          : data?.message ?? res.statusText ?? 'Falha ao enviar transferência.';
        setBanner('error', `Erro: ${msg}`);
        return;
      }

      if (data.externalId) {
        setWebhookExternalId(data.externalId);
      }
      setBanner('success', `Transferência ${data.status ?? 'CRIADA'} (id: ${data.id})`);
      setIdempotencyKey(makeKey('web'));
      setRefreshSeq((n) => n + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro de rede ao enviar transferência.';
      setBanner('error', `Erro: ${msg}`);
    } finally {
      setIsSubmittingTransfer(false);
    }
  }

  async function handleWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmittingWebhook) return;

    const trimmedExternalId = webhookExternalId.trim();
    if (!trimmedExternalId) {
      setBanner('error', 'Informe o externalId para simular o webhook.');
      return;
    }

    setIsSubmittingWebhook(true);
    setBanner('info', 'A enviar webhook...');

    const effectiveEventId = webhookEventId.trim() || makeKey('evt');

    try {
      const res = await fetch(`${API_URL}/webhooks/liquidante`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: effectiveEventId,
          externalId: trimmedExternalId,
          status: webhookStatus,
          payload: { source: 'web-simulator' },
        }),
      });

      const data = await readJsonSafely<{
        deduplicated?: boolean;
        message?: string | string[];
      }>(res);

      if (!res.ok) {
        const msg = Array.isArray(data?.message)
          ? data.message.join(', ')
          : data?.message ?? res.statusText ?? 'Falha ao enviar webhook.';
        setBanner('error', `Erro webhook: ${msg}`);
        return;
      }

      setBanner(
        data?.deduplicated ? 'info' : 'success',
        data?.deduplicated
          ? `Webhook duplicado ignorado (eventId: ${effectiveEventId})`
          : `Webhook processado: ${webhookStatus}`,
      );
      setWebhookEventId(makeKey('evt'));
      setRefreshSeq((n) => n + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erro de rede ao enviar webhook.';
      setBanner('error', `Erro webhook: ${msg}`);
    } finally {
      setIsSubmittingWebhook(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: '#0b0f19', color: '#e5e7eb', padding: '32px 16px' }}>
      <main style={{ maxWidth: 960, margin: '0 auto', fontFamily: 'system-ui, sans-serif' }}>
        <header style={{ marginBottom: 20 }}>
          <h1 style={{ margin: 0, fontSize: 26, color: '#f9fafb' }}>Serviço de Transferências</h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#9ca3af' }}>API: {API_URL}</p>
        </header>

        {statusMsg && (
          <div
            role="status"
            aria-live="polite"
            style={{
              padding: '12px 14px',
              marginBottom: 20,
              borderRadius: 10,
              fontSize: 14,
              ...bannerStyles[statusTone],
            }}
          >
            {statusMsg}
          </div>
        )}

        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: 14,
            marginBottom: 22,
          }}
        >
          {isLoadingAccounts ? (
            <div style={cardStyle}>Carregando contas...</div>
          ) : accounts.length === 0 ? (
            <div style={cardStyle}>Nenhuma conta encontrada.</div>
          ) : (
            accounts.map((acc) => {
              const selected = acc.id === selectedId;
              return (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => setSelectedId(acc.id)}
                  style={{
                    textAlign: 'left',
                    padding: 18,
                    borderRadius: 12,
                    border: selected ? '2px solid #38bdf8' : '1px solid #1f2937',
                    background: selected ? '#132238' : '#111827',
                    color: '#f9fafb',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: 16 }}>{acc.ownerName}</div>
                  <div style={{ fontSize: 12, color: '#9ca3af', marginTop: 2 }}>{acc.email}</div>
                  <div style={{ fontSize: 24, fontWeight: 700, marginTop: 10, color: '#34d399' }}>
                    {formatBRL(acc.balanceCents)}
                  </div>
                </button>
              );
            })
          )}
        </section>

        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: 18,
            marginBottom: 22,
          }}
        >
          <form onSubmit={handleTransfer} style={cardStyle}>
            <h2 style={{ margin: '0 0 14px', fontSize: 18, color: '#f9fafb' }}>Nova Transferência</h2>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                Tipo
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as 'INTERNAL' | 'EXTERNAL')}
                disabled={isSubmittingTransfer}
                style={inputStyle}
              >
                <option value="INTERNAL">INTERNAL</option>
                <option value="EXTERNAL">EXTERNAL</option>
              </select>
            </div>

            {type === 'INTERNAL' ? (
              <div style={{ marginBottom: 12 }}>
                <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                  Destino
                </label>
                <select
                  value={toAccountId}
                  onChange={(e) => setToAccountId(e.target.value)}
                  disabled={isSubmittingTransfer}
                  style={inputStyle}
                >
                  {accounts
                    .filter((a) => a.id !== selectedId)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.ownerName}
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              <div style={{ marginBottom: 12 }}>
                <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                  Conta externa
                </label>
                <input
                  value={externalAccount}
                  onChange={(e) => setExternalAccount(e.target.value)}
                  disabled={isSubmittingTransfer}
                  style={inputStyle}
                />
              </div>
            )}

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                Valor (R$)
              </label>
              <input
                value={amountReais}
                onChange={(e) => setAmountReais(e.target.value)}
                disabled={isSubmittingTransfer}
                inputMode="decimal"
                style={inputStyle}
              />
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                Idempotency-Key
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                  disabled={isSubmittingTransfer}
                  placeholder="auto-gerada ao enviar"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  type="button"
                  disabled={isSubmittingTransfer}
                  onClick={() => setIdempotencyKey(makeKey('web'))}
                  style={{
                    padding: '0 12px',
                    borderRadius: 8,
                    border: '1px solid #334155',
                    background: '#1e293b',
                    color: '#f8fafc',
                    cursor: isSubmittingTransfer ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Nova
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmittingTransfer || !selectedId}
              aria-busy={isSubmittingTransfer}
              style={{
                width: '100%',
                padding: '10px 16px',
                borderRadius: 8,
                border: 'none',
                background: isSubmittingTransfer ? '#1d4ed8' : '#2563eb',
                opacity: isSubmittingTransfer ? 0.7 : 1,
                color: '#fff',
                fontWeight: 600,
                cursor: isSubmittingTransfer ? 'not-allowed' : 'pointer',
              }}
            >
              {isSubmittingTransfer ? 'A enviar...' : 'Enviar'}
            </button>
          </form>

          <form onSubmit={handleWebhook} style={cardStyle}>
            <h2 style={{ margin: '0 0 14px', fontSize: 18, color: '#f9fafb' }}>
              Simular Webhook Liquidante
            </h2>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                externalId
              </label>
              <input
                value={webhookExternalId}
                onChange={(e) => setWebhookExternalId(e.target.value)}
                disabled={isSubmittingWebhook}
                placeholder="ext_..."
                style={inputStyle}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                eventId
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  value={webhookEventId}
                  onChange={(e) => setWebhookEventId(e.target.value)}
                  disabled={isSubmittingWebhook}
                  placeholder="auto-gerado ao disparar"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  type="button"
                  disabled={isSubmittingWebhook}
                  onClick={() => setWebhookEventId(makeKey('evt'))}
                  style={{
                    padding: '0 12px',
                    borderRadius: 8,
                    border: '1px solid #334155',
                    background: '#1e293b',
                    color: '#f8fafc',
                    cursor: isSubmittingWebhook ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Nova
                </button>
              </div>
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, color: '#cbd5e1', marginBottom: 5 }}>
                Status
              </label>
              <select
                value={webhookStatus}
                onChange={(e) => setWebhookStatus(e.target.value as 'COMPLETED' | 'REJECTED')}
                disabled={isSubmittingWebhook}
                style={inputStyle}
              >
                <option value="COMPLETED">COMPLETED</option>
                <option value="REJECTED">REJECTED (estorna)</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={isSubmittingWebhook}
              aria-busy={isSubmittingWebhook}
              style={{
                width: '100%',
                padding: '10px 16px',
                borderRadius: 8,
                border: 'none',
                background: '#059669',
                opacity: isSubmittingWebhook ? 0.7 : 1,
                color: '#fff',
                fontWeight: 600,
                cursor: isSubmittingWebhook ? 'not-allowed' : 'pointer',
              }}
            >
              {isSubmittingWebhook ? 'A disparar...' : 'Disparar Webhook'}
            </button>
          </form>
        </section>

        <section style={cardStyle}>
          <h2 style={{ margin: '0 0 12px', fontSize: 18, color: '#f9fafb' }}>
            Extrato — {activeStatement?.ownerName ?? 'Selecione uma conta'}
          </h2>
          {isLoadingStatement ? (
            <p style={{ color: '#9ca3af', margin: 0 }}>Carregando extrato...</p>
          ) : activeStatement?.entries.length ? (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid #334155', color: '#9ca3af' }}>
                    <th style={{ padding: '8px 10px' }}>Tipo</th>
                    <th style={{ padding: '8px 10px' }}>Valor</th>
                    <th style={{ padding: '8px 10px' }}>Descrição</th>
                  </tr>
                </thead>
                <tbody>
                  {activeStatement.entries.map((entry) => (
                    <tr key={entry.id} style={{ borderBottom: '1px solid #1f2937' }}>
                      <td
                        style={{
                          padding: '10px',
                          fontWeight: 600,
                          color: entry.type === 'CREDIT' ? '#34d399' : '#f87171',
                        }}
                      >
                        {entry.type}
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        {formatBRL(entry.amountCents)}
                      </td>
                      <td style={{ padding: '10px', color: '#cbd5e1' }}>{entry.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p style={{ color: '#9ca3af', margin: 0 }}>Nenhum lançamento ainda.</p>
          )}
        </section>
      </main>
    </div>
  );
}