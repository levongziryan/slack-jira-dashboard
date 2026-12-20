// Проверка после восстановления: расшифровываются ли секреты пользователей текущим SETTINGS_ENCRYPTION_KEY.
// Печатает только количество, без значений. Код выхода 1, если хотя бы один секрет не читается.
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const raw = (process.env.SETTINGS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || '').trim();
const key = crypto.createHash('sha256').update(raw).digest();

function readable(payload) {
  try {
    const [, iv, tag, ct] = payload.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    d.update(Buffer.from(ct, 'base64'));
    d.final();
    return true;
  } catch { return false; }
}
(async () => {
  const rows = (await prisma.userSetting.findMany({ select: { value: true } })).filter((r) => r.value.startsWith('v1:'));
  const bad = rows.filter((r) => !readable(r.value)).length;
  console.log(`секретов: ${rows.length}, не расшифрованы: ${bad}`);
  if (bad) process.exitCode = 1;
})().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
