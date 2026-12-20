// Поиск сообщений Slack (search.messages).
async function slackSearch(token: string, query: string, count = 50, page = 1) {
  const res = await fetch(
    `https://slack.com/api/search.messages?query=${encodeURIComponent(query)}&sort=timestamp&sort_dir=desc&count=${count}&page=${page}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
  );
  return res.json();
}

// Поиск с учётом выбранных каналов: если список задан, берём до трёх страниц результатов и оставляем только сообщения из него.
export async function slackSearchIn(token: string, query: string, allowed: Set<string>) {
  const first = await slackSearch(token, query, 50, 1);
  if (!first?.ok || allowed.size === 0) return first;
  const all: any[] = [...(first?.messages?.matches ?? [])];
  const pages = Math.min(3, first?.messages?.paging?.pages ?? 1);
  for (let p = 2; p <= pages; p++) {
    const next = await slackSearch(token, query, 50, p);
    if (!next?.ok) break;
    all.push(...(next?.messages?.matches ?? []));
  }
  first.messages = { ...(first.messages ?? {}), matches: all.filter((m) => allowed.has(String(m?.channel?.id ?? '').toUpperCase())) };
  return first;
}
