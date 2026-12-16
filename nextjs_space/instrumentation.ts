// Запускается один раз при старте сервера Next.js: планировщик автообновления каналов.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // задачи, которые шли во время перезапуска, получают понятную ошибку
  try {
    const { markInterruptedJobs } = await import('@/lib/jobs');
    const n = await markInterruptedJobs();
    if (n) console.log(`[jobs] прервано перезапуском: ${n}`);
  } catch (e: any) {
    console.error('[jobs] не удалось отметить прерванные задачи', e?.message ?? e);
  }
  const { startAutoRefresh } = await import('@/lib/autorefresh');
  startAutoRefresh();
}
