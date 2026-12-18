// Цены моделей Anthropic в долларах за миллион токенов: https://platform.claude.com/docs/en/about-claude/pricing
// Сверено 18.12.2026. Стоимость считается в момент вызова, поэтому смена цены не меняет прошлые дни.
type Price = { input: number; output: number; long?: { over: number; input: number; output: number } };

const PRICES: Record<string, Price> = {
  // У Haiku 5.5 запрос длиннее 100 000 токенов целиком оплачивается дороже.
  'claude-haiku-5-5': { input: 0.1, output: 0.5, long: { over: 100_000, input: 0.5, output: 2.5 } },
  'claude-haiku-4-5': { input: 1, output: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-sonnet-4-6': { input: 3, output: 15 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-opus-4-7': { input: 5, output: 25 },
  'claude-opus-4-6': { input: 5, output: 25 },
  'claude-fable-5-2': { input: 8, output: 40 },
  'claude-fable-5-1': { input: 10, output: 50 },
  'claude-fable-5': { input: 10, output: 50 },
};

// null: модели нет в таблице. Кэш промптов дашборд не использует, поэтому его цены здесь не учтены.
export function llmCostUsd(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = PRICES[model.replace(/-\d{8}$/, '')];
  if (!p) return null;
  const rate = p.long && inputTokens > p.long.over ? p.long : p;
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
}
