# Serviço de Transferências Bancárias

Sistema de transferências financeiras desenvolvido com foco em consistência transacional, segurança de webhooks e resiliência.

## Arquitetura
- **apps/api (NestJS + Prisma + PostgreSQL):** API principal, regras de negócio, limites e webhooks.
- **apps/web (Next.js):** Interface web.
- **apps/liquidante (Bun):** Simulador de liquidante externo.

## Regras de Negócio e Segurança
- Limite por transação: R$ 5.000,00
- Limite diário: R$ 20.000,00
- Limite noturno (BRT): R$ 1.000,00
- Idempotência e validação de webhook via HMAC-SHA256.

## Como Executar
1. `docker compose up -d`
2. `apps/api`: `npm install && npm run start:dev`
3. `apps/liquidante`: `bun install && bun run src/index.ts`
4. `apps/web`: `npm install && npm run dev`

## Testes
Em `apps/api`, rode `npm test` (8/8 testes passando).
