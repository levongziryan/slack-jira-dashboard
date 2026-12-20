import test from 'node:test';
import assert from 'node:assert/strict';
import { isDue, isTimeZone, localTime, parseMode, parseSchedule } from '@/lib/schedule';

const d = (iso: string) => new Date(iso);
const MSQ = { SCHEDULE_TZ: 'Europe/Minsk' }; // UTC+3 круглый год
// 18.12.2026 - пятница, 19.12.2026 - суббота
const work = parseSchedule({ ...MSQ, SCHEDULE_DAYS: '1,2,3,4,5', SCHEDULE_FROM: '09:00', SCHEDULE_TO: '18:00' });

test('без настроек всё как раньше: круглосуточно, только интервал', () => {
  const s = parseSchedule({});
  assert.equal(isDue(30, null, d('2026-12-19T00:05:00Z'), s), true);
  assert.equal(isDue(30, d('2026-12-19T00:00:00Z'), d('2026-12-19T00:20:00Z'), s), false);
  assert.equal(isDue(30, d('2026-12-19T00:00:00Z'), d('2026-12-19T00:29:30Z'), s), true);
});

test('частота: выключено, минуты, точное время', () => {
  assert.equal(parseMode(undefined), null);
  assert.equal(parseMode('0'), null);
  assert.equal(parseMode('15'), 15);
  assert.equal(parseMode('times'), 'times');
  assert.equal(isDue(null, null, new Date(), work), false);
});

test('рабочие часы по поясу пользователя, конец не включён', () => {
  assert.equal(isDue(15, null, d('2026-12-18T05:59:00Z'), work), false); // 08:59
  assert.equal(isDue(15, null, d('2026-12-18T06:00:00Z'), work), true);  // 09:00, сразу в начале дня
  assert.equal(isDue(15, null, d('2026-12-18T14:59:00Z'), work), true);  // 17:59
  assert.equal(isDue(15, null, d('2026-12-18T15:00:00Z'), work), false); // 18:00
});

test('выходной не обновляется, день недели считается в поясе пользователя', () => {
  assert.equal(isDue(15, null, d('2026-12-19T09:00:00Z'), work), false);
  const always = parseSchedule({ ...MSQ, SCHEDULE_DAYS: '6' });
  assert.equal(isDue(15, null, d('2026-12-18T21:30:00Z'), always), true); // в Минске уже суббота
});

test('часы через полночь', () => {
  const night = parseSchedule({ ...MSQ, SCHEDULE_FROM: '22:00', SCHEDULE_TO: '06:00' });
  assert.equal(isDue(15, null, d('2026-12-18T20:00:00Z'), night), true);  // 23:00
  assert.equal(isDue(15, null, d('2026-12-18T02:00:00Z'), night), true);  // 05:00
  assert.equal(isDue(15, null, d('2026-12-18T09:00:00Z'), night), false); // 12:00
});

test('точное время: один раз на каждое время', () => {
  const s = parseSchedule({ ...MSQ, SCHEDULE_TIMES: '18:00,09:00' });
  assert.equal(isDue('times', d('2026-12-17T15:02:00Z'), d('2026-12-18T05:58:00Z'), s), false);
  assert.equal(isDue('times', d('2026-12-17T15:02:00Z'), d('2026-12-18T06:03:00Z'), s), true);
  assert.equal(isDue('times', d('2026-12-18T06:03:00Z'), d('2026-12-18T06:08:00Z'), s), false);
  assert.equal(isDue('times', d('2026-12-18T06:03:00Z'), d('2026-12-18T15:01:00Z'), s), true);
});

test('точное время: пропущенное сегодня отрабатывает один раз, вчерашнее нет', () => {
  const s = parseSchedule({ ...MSQ, SCHEDULE_TIMES: '09:00,12:00' });
  assert.equal(isDue('times', d('2026-12-17T09:01:00Z'), d('2026-12-18T11:00:00Z'), s), true); // 14:00, пропущены оба
  assert.equal(isDue('times', d('2026-12-18T11:00:00Z'), d('2026-12-18T11:05:00Z'), s), false);
  assert.equal(isDue('times', d('2026-12-17T06:01:00Z'), d('2026-12-18T05:00:00Z'), s), false); // вчерашние 12:00
});

test('точное время и рабочие часы: конец часов срабатывает, время вне часов и в выходной нет', () => {
  const s = { ...work, times: [8 * 60, 18 * 60] };
  assert.equal(isDue('times', null, d('2026-12-18T05:05:00Z'), s), false);
  assert.equal(isDue('times', null, d('2026-12-18T15:03:00Z'), s), true);
  assert.equal(isDue('times', null, d('2026-12-19T15:03:00Z'), s), false);
  assert.equal(isDue('times', null, d('2026-12-18T15:03:00Z'), work), false); // время не задано
});

test('летнее время учитывается', () => {
  assert.equal(localTime(d('2026-07-01T12:00:00Z'), 'Europe/Berlin').minutes, 14 * 60);
  assert.equal(localTime(d('2026-12-18T12:00:00Z'), 'Europe/Berlin').minutes, 13 * 60);
  assert.deepEqual(localTime(d('2026-12-18T21:00:00Z'), 'Europe/Minsk'), { date: '2026-12-19', day: 6, minutes: 0 });
});

test('неверные значения не ломают расписание', () => {
  const s = parseSchedule({ SCHEDULE_TZ: 'Mars/Base', SCHEDULE_DAYS: '9', SCHEDULE_FROM: '99:99', SCHEDULE_TIMES: 'утром' });
  assert.deepEqual(s, { tz: 'Europe/Minsk', days: [1, 2, 3, 4, 5, 6, 7], from: 0, to: 1440, times: [] });
  assert.equal(isTimeZone('Mars/Base'), false);
});
