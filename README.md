# Serviço de Transferências

Monorepo com **NestJS (`apps/api`)**, **Bun (`apps/liquidante`)** e **Next.js 16 (`apps/web`)** para transferências internas e externas com idempotência, controle de concorrência, limites em BRT (`America/Sao_Paulo`) e webhooks assinados.

## URLs Públicas e Contas de Teste
- **Web:** pendente de publicação (local: `http://localhost:3000`)
- **API:** pendente de publicação (local: `http://localhost:3001`)
- **Liquidante:** pendente de publicação (local: `http://localhost:3002`)
- **Contas seedadas:**
  - Conta A: `<ownerName>` (`<email>`, `id: <uuid>`, saldo inicial: `R$ <valor>`)
  - Conta B: `<ownerName>` (`<email>`, `id: <uuid>`, saldo inicial: `R$ <valor>`)

## Smoke Test (Público)
- **Transferência interna:** pendente de execução (saldo origem cai, destino sobe, extrato atualizado).
- **Externa aprovada:** pendente de execução (PENDING -> COMPLETED via webhook assinado).
- **Externa rejeitada + repetição:** pendente de execução (estorno único no REJECTED; eventId repetido deduplicado).

## Arquitetura e Decisões Técnicas
- **Valores monetários:** sempre em centavos inteiros (`amountCents`, `balanceCents`), com parser estrito no front para evitar `NaN` e arredondamento float.
- **Limites (`America/Sao_Paulo`):** máximo de R$ 5.000,00 por transferência, R$ 1.000,00 no período noturno (20h–06h BRT) e R$ 20.000,00 diários por conta (abatendo estornos de transferências rejeitadas no dia).
- **Concorrência e idempotência:** transações `Serializable` com retry em `P2034`, débito atômico condicionado a saldo (`updateMany`), validação de conflito `409` quando `Idempotency-Key` é reutilizada com payload divergente e deduplicação de webhooks por `eventId` (`P2002`).
- **Resiliência ao liquidante:** respostas `503` ou timeouts na chamada externa mantêm a transferência em `PENDING` para resolução via webhook assinado, evitando estorno prematuro.
- **Segurança de webhooks:** validação `HMAC-SHA256` e transição condicional apenas a partir de `PENDING`.

## Como Rodar Localmente
```bash
# 1. Subir PostgreSQL e configurar variáveis (.env a partir de .env.example)
# 2. Aplicar schema do Prisma (e seed, se aplicável)
npx --prefix apps/api prisma migrate deploy

# 3. Rodar lint, testes e builds
npm --prefix apps/api run lint
npm --prefix apps/api test
npm --prefix apps/api run build
bun test --cwd apps/liquidante
npm --prefix apps/web run lint
npm --prefix apps/web run build
```

## Fora do Escopo / Trade-offs
- Autenticação/autorização de usuários e RBAC completos.
- Fila distribuída/worker dedicado para reenvio assíncrono de webhooks e polling de `PENDING`.
- Rate limiting na borda e observabilidade centralizada (métricas/tracing).

### Webhook do Liquidante (`POST /webhooks/liquidante`)

- **Headers obrigatórios:**
  - `x-timestamp`: Unix epoch em segundos (janela padrão de 300s).
  - `x-signature-256`: `sha256=<hex>` calculado com `HMAC-SHA256` sobre `${timestamp}.${rawBody}` usando `WEBHOOK_SECRET`.
- **Idempotência:** eventos repetidos com o mesmo `eventId` retornam `deduplicated: true`; transferências em estado terminal não sofrem novo estorno.
