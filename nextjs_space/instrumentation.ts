// Запускается один раз при старте сервера Next.js: планировщик автообновления каналов.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { startAutoRefresh } = await import('@/lib/autorefresh');
  startAutoRefresh();
}
