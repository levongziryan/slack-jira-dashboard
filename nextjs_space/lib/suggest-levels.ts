// Предложения обещаний по источникам: для каждого источника и направления либо "выключено" (off),
// либо порог уверенности модели в процентах. Общий файл для сервера и интерфейса, без доступа к базе.
export type SuggestLevels = { mine: number | null; incoming: number | null }; // доля 0..1, null: выключено

export const SUGGEST_PATTERN = /^(off|50|60|70|80|90)$/;

export const SUGGEST_OPTIONS: [string, string][] = [
  ['off', 'Не предлагать'],
  ['50', 'Предлагать почти всё (уверенность от 50%)'],
  ['60', 'Обычный отбор (от 60%)'],
  ['70', 'Строже (от 70%)'],
  ['80', 'Строго (от 80%)'],
  ['90', 'Только явные обещания (от 90%)'],
];

// Значение настройки -> порог. Пустое или неизвестное значение: берётся значение по умолчанию.
export function parseSuggestLevel(value: string, fallback: string): number | null {
  const v = SUGGEST_PATTERN.test(value) ? value : fallback;
  return v === 'off' ? null : Number(v) / 100;
}

export const suggestOff = (l: SuggestLevels) => l.mine === null && l.incoming === null;
