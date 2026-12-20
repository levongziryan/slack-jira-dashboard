// Разбор очереди несколькими потоками с остановкой. true: остановлено пользователем, часть осталась несделанной.
export async function runQueue<T>(items: T[], workers: number, cancelled: () => Promise<boolean>, run: (item: T) => Promise<void>): Promise<boolean> {
  const queue = [...items];
  let stopped = false;
  const worker = async () => {
    while (queue.length) {
      if (await cancelled()) { stopped = true; return; }
      if (!queue.length) return; // пока проверяли остановку, последнее взял соседний поток
      await run(queue.shift()!);
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  return stopped;
}
