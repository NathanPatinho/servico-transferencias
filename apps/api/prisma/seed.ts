import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const alice = await prisma.account.upsert({
    where: { email: 'alice@banco.dev' },
    update: {},
    create: {
      ownerName: 'Alice Silva',
      email: 'alice@banco.dev',
      balanceCents: 100_000, // R$ 1.000,00
    },
  });

  const bob = await prisma.account.upsert({
    where: { email: 'bob@banco.dev' },
    update: {},
    create: {
      ownerName: 'Bob Souza',
      email: 'bob@banco.dev',
      balanceCents: 25_000, // R$ 250,00
    },
  });

  console.log('Seed concluído:', { alice: alice.id, bob: bob.id });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });