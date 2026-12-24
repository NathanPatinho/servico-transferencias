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

function formatBRL(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function makeKey(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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

export default function HomePage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [statement, setStatement] = useState<AccountStatement | null>(null);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [refreshSeq, setRefreshSeq] = useState(0);

  const [type, setType] = useState<'INTERNAL' | 'EXTERNAL'>('INTERNAL');
  const [toAccountId, setToAccountId] = useState<string>('');
  const [externalAccount, setExternalAccount] = useState('Banco X - Ag 0001 CC 12345-6');
  const [amountReais, setAmountReais] = useState('50.00');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const [webhookExternalId, setWebhookExternalId] = useState('');
  const [webhookEventId, setWebhookEventId] = useState('');
  const [webhookStatus, setWebhookStatus] = useState<'COMPLETED' | 'REJECTED'>('REJECTED');

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${API_URL}/accounts`, { signal: controller.signal })
      .then((res) => res.json())
      .then((data: Account[]) => {
        setAccounts(data);
        if (data.length > 0) {
          setSelectedId((prev) => prev || data[0].id);
          if (data.length > 1) {
            setToAccountId((prev) => prev || data[1].id);
          }
        }
      })
      .catch(() => {
        // Ignora abort/erro de rede no carregamento inicial
      });

    return () => controller.abort();
  }, [refreshSeq]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();

    fetch(`${API_URL}/accounts/${selectedId}/statement`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AccountStatement | null) => {
        if (data) {
          setStatement(data);
        }
      })
      .catch(() => {
        // Ignora abort/erro de rede no carregamento do extrato
      });

    return () => controller.abort();
  }, [selectedId, refreshSeq]);

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg('A enviar transferência...');
    const amountCents = Math.round(Number(amountReais.replace(',', '.')) * 100);
    const effectiveKey = idempotencyKey.trim() || makeKey('web');

    const res = await fetch(`${API_URL}/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': effectiveKey,
      },
      body: JSON.stringify({
        fromAccountId: selectedId,
        toAccountId: type === 'INTERNAL' ? toAccountId : undefined,
        externalAccount: type === 'EXTERNAL' ? externalAccount : undefined,
        amountCents,
        type,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Erro: ${data.message ?? res.statusText}`);
      return;
    }

    if (data.externalId) {
      setWebhookExternalId(data.externalId);
    }
    setStatusMsg(`Transferência ${data.status} (id: ${data.id})`);
    setIdempotencyKey(makeKey('web'));
    setRefreshSeq((n) => n + 1);
  }

  async function handleWebhook(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg('A enviar webhook...');
    const effectiveEventId = webhookEventId.trim() || makeKey('evt');

    const res = await fetch(`${API_URL}/webhooks/liquidante`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: effectiveEventId,
        externalId: webhookExternalId,
        status: webhookStatus,
        payload: { source: 'web-simulator' },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      setStatusMsg(`Erro webhook: ${data.message ?? res.statusText}`);
      return;
    }

    setStatusMsg(
      data.deduplicated
        ? `Webhook duplicado ignorado (eventId: ${effectiveEventId})`
        : `Webhook processado: ${webhookStatus}`,
    );
    setWebhookEventId(makeKey('evt'));
    setRefreshSeq((n) => n + 1);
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
            style={{
              padding: '12px 14px',
              marginBottom: 20,
              background: '#172554',
              border: '1px solid #1d4ed8',
              color: '#dbeafe',
              borderRadius: 10,
              fontSize: 14,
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
          {accounts.map((acc) => {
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
          })}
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
                  placeholder="auto-gerada ao enviar"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  type="button"
                  onClick={() => setIdempotencyKey(makeKey('web'))}
                  style={{
                    padding: '0 12px',
                    borderRadius: 8,
                    border: '1px solid #334155',
                    background: '#1e293b',
                    color: '#f8fafc',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Nova
                </button>
              </div>
            </div>

            <button
              type="submit"
              style={{
                width: '100%',
                padding: '10px 16px',
                borderRadius: 8,
                border: 'none',
                background: '#2563eb',
                color: '#fff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Enviar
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
                  placeholder="auto-gerado ao disparar"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  type="button"
                  onClick={() => setWebhookEventId(makeKey('evt'))}
                  style={{
                    padding: '0 12px',
                    borderRadius: 8,
                    border: '1px solid #334155',
                    background: '#1e293b',
                    color: '#f8fafc',
                    cursor: 'pointer',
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
                style={inputStyle}
              >
                <option value="COMPLETED">COMPLETED</option>
                <option value="REJECTED">REJECTED (estorna)</option>
              </select>
            </div>

            <button
              type="submit"
              style={{
                width: '100%',
                padding: '10px 16px',
                borderRadius: 8,
                border: 'none',
                background: '#059669',
                color: '#fff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Disparar Webhook
            </button>
          </form>
        </section>

        <section style={cardStyle}>
          <h2 style={{ margin: '0 0 12px', fontSize: 18, color: '#f9fafb' }}>
            Extrato — {statement?.ownerName ?? 'Selecione uma conta'}
          </h2>
          {statement?.entries.length ? (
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
                  {statement.entries.map((entry) => (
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