// Состояние базы для scripts/migrate.sh: empty (пустая), legacy (таблицы есть, миграций нет), managed (миграции ведутся).
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
(async () => {
  const has = async (t) => (await prisma.$queryRawUnsafe(`SELECT to_regclass('public."${t}"') IS NOT NULL AS ok`))[0].ok;
  let state = 'empty';
  if (await has('User')) {
    const applied = (await has('_prisma_migrations'))
      && (await prisma.$queryRawUnsafe('SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL'))[0].n > 0;
    state = applied ? 'managed' : 'legacy';
  }
  console.log(state);
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
