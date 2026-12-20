import test from 'node:test';
import assert from 'node:assert/strict';
import { runQueue } from '@/lib/queue';

const tick = () => new Promise<void>((r) => setImmediate(r));

test('очередь: каждый элемент один раз, лишних запусков нет при любом числе потоков', async () => {
  for (const n of [0, 1, 2, 3, 4, 5]) for (const workers of [1, 2, 3]) {
    const items = Array.from({ length: n }, (_, i) => `K-${i}`);
    const seen: string[] = [];
    const stopped = await runQueue(items, workers, async () => { await tick(); return false; }, async (x) => { await tick(); seen.push(x); });
    assert.deepEqual(seen.sort(), items, `${n} задач, ${workers} потоков`);
    assert.equal(stopped, false);
  }
});

test('очередь: остановка сохраняет сделанное и не берёт новое', async () => {
  const seen: number[] = [];
  const stopped = await runQueue([1, 2, 3, 4, 5], 2, async () => seen.length >= 2, async (x) => { await tick(); seen.push(x); });
  assert.equal(stopped, true);
  assert.ok(seen.length >= 2 && seen.length < 5);
});
