// Загрузка бэкапа базы на Google Диск через Apps Script дашборда (действие "backup").
// Запуск на сервере: pg_dump ... | docker exec -i dashboard-app-1 node scripts/backup-upload.cjs <имя файла>
// Адрес и секрет скрипта берутся из настроек первого пользователя (раздел "Google-таблица"),
// секрет расшифровывается тем же ключом, что и в приложении (lib/crypto.ts).
// Файл шифруется паролем из настройки BACKUP_PASSPHRASE в формате openssl:
//   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -in X.dump.enc -out X.dump
// Без пароля файл на Диск не отправляется.
// Ошибка пишется в журнал ошибок дашборда и в код выхода.
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

function key() {
  const raw = (process.env.SETTINGS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || '').trim();
  return crypto.createHash('sha256').update(raw).digest();
}
function decrypt(payload) {
  try {
    const [v, iv, tag, ct] = String(payload).split(':');
    if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
// Совместимо с `openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256`:
// "Salted__" + соль 8 байт + шифротекст; ключ и IV из PBKDF2-SHA256.
const ITER = 200000;
function encryptOpenssl(buf, pass) {
  const salt = crypto.randomBytes(8);
  const kiv = crypto.pbkdf2Sync(pass, salt, ITER, 48, 'sha256');
  const c = crypto.createCipheriv('aes-256-cbc', kiv.subarray(0, 32), kiv.subarray(32, 48));
  return Buffer.concat([Buffer.from('Salted__'), salt, c.update(buf), c.final()]);
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.on('error', reject);
  });
}

async function main() {
  const name = String(process.argv[2] || '').trim();
  if (!/^[\w.-]{5,80}$/.test(name)) throw new Error('Имя файла бэкапа не задано или некорректно');
  const data = await readStdin();
  if (data.length < 100) throw new Error(`Пустой бэкап (${data.length} байт)`);

  const user = await prisma.user.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!user) throw new Error('Нет пользователей');
  const rows = await prisma.userSetting.findMany({
    where: { userId: user.id, key: { in: ['SHEETS_WEBHOOK_URL', 'SHEETS_WEBHOOK_TOKEN', 'BACKUP_PASSPHRASE'] } },
  });
  const passRow = rows.find((r) => r.key === 'BACKUP_PASSPHRASE')?.value;
  const pass = passRow ? decrypt(passRow) : null;
  if (!pass) {
    const msg = 'Бэкап не отправлен: задайте пароль шифрования бэкапа (Подключения, раздел Google-таблица)';
    await prisma.errorLog.create({ data: { id: crypto.randomUUID(), userId: user.id, source: 'бэкап на Google Диск', message: msg } }).catch(() => {});
    throw new Error(msg);
  }
  const url = (rows.find((r) => r.key === 'SHEETS_WEBHOOK_URL')?.value || process.env.SHEETS_WEBHOOK_URL || '').trim();
  const tokenRow = rows.find((r) => r.key === 'SHEETS_WEBHOOK_TOKEN')?.value;
  const token = (tokenRow ? decrypt(tokenRow) : process.env.SHEETS_WEBHOOK_TOKEN) || '';
  if (!url || !token) throw new Error('Не настроен Apps Script (раздел "Google-таблица" в Подключениях)');

  const res = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({ token, action: 'backup', name: `${name}.enc`, data: encryptOpenssl(data, pass).toString('base64') }),
    redirect: 'follow',
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let out = null;
  try { out = JSON.parse(text); } catch { /* не JSON: старая версия скрипта или ошибка Google */ }
  if (!out || !out.ok) {
    const map = {
      forbidden: 'Скрипт отклонил секрет',
      'bad request': 'Скрипт не знает действие backup: обновите код Apps Script и выпустите новую версию',
    };
    const reason = out ? map[out.error] || String(out.error) : `HTTP ${res.status}, ответ не JSON (обновите код Apps Script)`;
    await prisma.errorLog.create({
      data: { id: crypto.randomUUID(), userId: user.id, source: 'бэкап на Google Диск', message: reason.slice(0, 1000) },
    }).catch(() => {});
    throw new Error(reason);
  }
  console.log(`OK ${name}.enc ${data.length} байт (зашифровано), на Диске копий: ${out.kept ?? '?'}`);
}

main()
  .catch((e) => { console.error('ОШИБКА', e && e.message ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
