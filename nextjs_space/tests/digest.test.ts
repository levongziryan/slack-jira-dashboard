import test from 'node:test';
import assert from 'node:assert/strict';
import { collectDigest, digestDue, digestEmpty, digestText, digestTime, type DigestPromise } from '@/lib/digest';
import { parseSchedule } from '@/lib/schedule';

const p = (id: string, o: Partial<DigestPromise> = {}): DigestPromise => ({
  id, action: `дело ${id}`, toWhom: '', author: '', channel: '', deadline: '', status: 'active', createdAt: new Date('2026-12-20T10:00:00Z'), ...o,
});
const today = '2026-12-21';
const since = new Date('2026-12-20T06:00:00Z');

test('дайджест: свои просроченные и сегодняшние, чужие просроченные, новые предложения с прошлого раза', () => {
  const d = collectDigest([
    p('S-1', { deadline: '2026-12-19' }),
    p('S-2', { deadline: today }),
    p('S-3', { deadline: '2026-12-25' }),
    p('SI-4', { deadline: '2026-12-18', author: 'Олег' }),
    p('TI-5', { deadline: today }),
    p('T-6', { status: 'suggested' }),
    p('T-7', { status: 'suggested', createdAt: new Date('2026-12-19T10:00:00Z') }),
    p('P-8', { deadline: '2026-12-01', status: 'completed' }),
  ], today, since);
  assert.deepEqual([d.overdue, d.today, d.waitingOverdue, d.suggested].map((x) => x.map((i) => i.id)), [['S-1'], ['S-2'], ['SI-4'], ['T-6']]);
  assert.equal(digestEmpty(d), false);
});

test('текст: разделы со счётчиком, срок по-русски, длинный раздел обрезан, ссылка в конце', () => {
  const many = Array.from({ length: 9 }, (_, i) => p(`S-${i}`, { deadline: '2026-12-20', toWhom: 'Анне' }));
  const text = digestText(collectDigest([...many, p('SI-1', { deadline: '2026-12-19', author: 'Олег Ким', action: 'Пришлёт договор.' })], today, since), '21.12.2026', 'https://example.test');
  const lines = text.split('\n');
  assert.equal(lines[0], 'Дайджест обещаний на 21.12.2026');
  assert.ok(lines.includes('Просрочено (9)'));
  assert.ok(lines.includes('• дело S-0, для Анне (срок был 20.12)'));
  assert.ok(lines.includes('  и ещё 2'));
  assert.ok(lines.includes('• Олег Ким: Пришлёт договор (срок был 19.12)'));
  assert.equal(lines.at(-1), 'https://example.test');
  assert.ok(!text.includes('Срок сегодня'));
});

test('пустой дайджест говорит, что срочного нет', () => {
  const d = collectDigest([], today, since);
  assert.equal(digestEmpty(d), true);
  assert.match(digestText(d, '21.12.2026', 'u'), /Просроченного и срочного нет/);
});

test('время отправки: раз в день после выбранного времени, только в рабочие дни, часы обновления не мешают', () => {
  const s = parseSchedule({ SCHEDULE_TZ: 'Europe/Minsk', SCHEDULE_DAYS: '1,2,3,4,5', SCHEDULE_FROM: '10:00', SCHEDULE_TO: '18:00' });
  const t = digestTime('09:00');
  assert.equal(t, 540);
  assert.equal(digestTime(''), null);
  assert.equal(digestTime('9:00'), null);
  // 21.12.2026 понедельник; 09:00 в Минске = 06:00 UTC
  const yesterday = new Date('2026-12-20T06:30:00Z');
  assert.equal(digestDue(t, yesterday, new Date('2026-12-21T05:55:00Z'), s), false);
  assert.equal(digestDue(t, yesterday, new Date('2026-12-21T06:02:00Z'), s), true);
  assert.equal(digestDue(t, new Date('2026-12-21T06:02:00Z'), new Date('2026-12-21T09:00:00Z'), s), false);
  assert.equal(digestDue(t, new Date('2026-12-18T06:02:00Z'), new Date('2026-12-19T06:05:00Z'), s), false); // суббота
  assert.equal(digestDue(null, null, new Date('2026-12-21T06:02:00Z'), s), false);
});
