// Подмена сети: неизвестный адрес роняет тест, наружу ничего не уходит.
type Handler = (url: URL, init: any) => unknown;
const real = globalThis.fetch;

export function fakeFetch(routes: Record<string, Handler>) {
  const calls: { url: string; body: any }[] = [];
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(String(input?.url ?? input));
    const body = typeof init?.body === 'string' ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : undefined;
    calls.push({ url: url.href, body });
    const key = Object.keys(routes).find((k) => url.href.startsWith(k));
    if (!key) throw new Error(`Неожиданный запрос в тесте: ${url.href}`);
    const out = routes[key](url, { ...init, body });
    return out instanceof Response ? out : Response.json(out);
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
}

// Ответ Anthropic Messages API с заданным текстом.
export const llmText = (text: string) => ({
  content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 },
});
export const ANTHROPIC = 'https://api.anthropic.com/v1/messages';
