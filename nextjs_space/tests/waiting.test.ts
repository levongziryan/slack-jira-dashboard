import test from 'node:test';
import assert from 'node:assert/strict';
import { groupWaiting, reminderText } from '@/lib/waiting';

const it = (id: string, person: string, deadline = '', action = id) => ({ id, person, deadline, action, channel: '', permalink: '', datetime: `2026-12-0${id}` });

test('«Жду»: люди по срочности, без автора в конце, одно имя не двоится', () => {
  const g = groupWaiting([it('1', ''), it('2', 'Олег Ким'), it('3', 'Анна  Смирнова', '2026-12-25'), it('4', '@анна смирнова', '2026-12-10'), it('5', '', '2026-12-01')], '2026-12-20');
  assert.deepEqual(g.map((x) => x.items.map((i) => i.id)), [['4', '3'], ['2'], ['5', '1']]);
  assert.equal(g[0].overdue, 1);
  assert.equal(g[2].person, '');
});

test('текст напоминания: одно дело в строку, несколько списком, просроченный срок назван прошедшим', () => {
  assert.equal(reminderText([it('1', '', '2026-12-19', 'Пришлёт данные.')], '2026-12-20'), 'Привет! Подскажи, пожалуйста, как продвигается: Пришлёт данные (срок был 19.12)?');
  assert.equal(reminderText([it('1', '', '2026-12-20', 'Доступ'), it('2', '', '', 'Договор')], '2026-12-20'), 'Привет! Подскажи, пожалуйста, как продвигается:\n- Доступ (срок 20.12)\n- Договор');
});
