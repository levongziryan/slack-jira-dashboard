// «Жду»: что обещали мне и мои вопросы без ответа (question - текст вопроса), по людям. Чистые функции: работают на сервере и в браузере.
export type WaitingItem = { id: string; person: string; action: string; deadline: string; channel: string; permalink: string; datetime: string; question?: string };
export type WaitingGroup = { person: string; overdue: number; items: WaitingItem[] };

const LAST = '9999-99-99'; // без срока идут после записей со сроком
const byDeadline = (a: WaitingItem, b: WaitingItem) =>
  (a.deadline || LAST).localeCompare(b.deadline || LAST) || a.datetime.localeCompare(b.datetime);

// Люди по срочности: у кого раньше срок, тот выше. Записи без автора собираются в последнюю группу с пустым именем.
export function groupWaiting(items: WaitingItem[], today: string): WaitingGroup[] {
  const map = new Map<string, WaitingGroup>();
  for (const it of [...items].sort(byDeadline)) {
    const person = it.person.replace(/^@+/, '').replace(/\s+/g, ' ').trim();
    const key = person.toLowerCase();
    if (!map.has(key)) map.set(key, { person, overdue: 0, items: [] });
    const g = map.get(key)!;
    g.items.push(it);
    if (it.deadline && it.deadline < today) g.overdue++;
  }
  return [...map.values()].sort((a, b) =>
    Number(!a.person) - Number(!b.person) || byDeadline(a.items[0], b.items[0]) || a.person.localeCompare(b.person, 'ru'));
}

const ru = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

// Текст напоминания. Без имени и рода: их в данных нет, а ошибка в личном сообщении заметна.
export function reminderText(items: Pick<WaitingItem, 'action' | 'deadline' | 'question'>[], today: string): string {
  const line = (it: Pick<WaitingItem, 'action' | 'deadline' | 'question'>) => it.question ? `мой вопрос «${it.question}»`
    : `${it.action.trim().replace(/[.\s]+$/, '')}${it.deadline ? ` (${it.deadline < today ? 'срок был' : 'срок'} ${ru(it.deadline)})` : ''}`;
  if (items.every((it) => it.question)) {
    return items.length === 1 ? `Привет! Напомню про ${line(items[0])}` : `Привет! Напомню про мои вопросы:\n${items.map((it) => `- ${it.question}`).join('\n')}`;
  }
  if (items.length === 1) return `Привет! Подскажи, пожалуйста, как продвигается: ${line(items[0])}?`;
  return `Привет! Подскажи, пожалуйста, как продвигается:\n${items.map((it) => `- ${line(it)}`).join('\n')}`;
}
