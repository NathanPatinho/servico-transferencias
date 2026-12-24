# Serviço de Transferências

Monorepo de serviço transacional de transferências focado em consistência financeira, idempotência, controle de concorrência e segurança de webhooks.

## Arquitetura

- pps/api: API REST em NestJS + Prisma (transações Serializable, retry em P2034, limites diários/noturnos e processamento idempotente de webhooks).
- pps/web: Aplicação frontend em Next.js.
- pps/liquidante: Simulador de liquidante externo em Bun (caos controlado, atrasos e emissão de webhooks assinados).
- prisma: Schema e migrações do banco de dados.

## Variáveis de ambiente obrigatórias

- DATABASE_URL: String de conexão do PostgreSQL.
- WEBHOOK_SECRET: Segredo compartilhado para assinatura e validação HMAC (x-timestamp + x-signature-256). Sem valor padrão em código ou Compose.
- WEBHOOK_URL / LIQUIDATOR_URL: Endpoints de integração entre API e liquidante conforme o ambiente.

## Regras financeiras e segurança

- **Concorrência:** Criação de transferências em isolamento Serializable com retry automático para conflitos P2034.
- **Idempotência:** Chave de idempotência nas transferências e deduplicação por eventId nos webhooks.
- **Transições seguras:** Atualização condicional (updateMany) para evitar duplo processamento ou estorno duplicado em REJECTED.
- **Limites:** Validação de janelas diárias/noturnos no fuso de Brasília (America/Sao_Paulo, h23).
- **HMAC:** Validação estrita de timestamp, formato hexadecimal e comparação timing-safe.

## Comandos

### API (NestJS)

`ash
cd apps/api
npm run build
npm test
`

### Liquidante (Bun)

`ash
bunx --cwd apps/liquidante tsc --noEmit
`

### Docker Compose

`ash
WEBHOOK_SECRET=<seu-segredo-forte> docker compose up --build
`
