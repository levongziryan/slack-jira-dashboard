import test from 'node:test';
import assert from 'node:assert/strict';
import { useFakePrisma } from './helpers/fake-prisma';
import { hasStopWord, parseStopWords } from '@/lib/stopwords';
import { parseSuggestLevel } from '@/lib/suggest-levels';

useFakePrisma();

test('стоп-слова: разделители, регистр, короткие отбрасываются', () => {
  const w = parseStopWords('Дайджест, ежедневный отчёт;\nя');
  assert.deepEqual(w, ['дайджест', 'ежедневный отчёт']);
  assert.equal(hasStopWord('Утренний ДАЙДЖЕСТ', w), true);
  assert.equal(hasStopWord(null, w), false);
});

test('порог предложений: выключено, проценты, неизвестное значение', () => {
  assert.equal(parseSuggestLevel('off', '60'), null);
  assert.equal(parseSuggestLevel('80', '60'), 0.8);
  assert.equal(parseSuggestLevel('', '60'), 0.6);
  assert.equal(parseSuggestLevel('55', 'off'), null);
});

test('правила «Не предлагать»: канал и автор, пустые поля не совпадают', async () => {
  const { isMuted } = await import('@/lib/suggest-rules');
  const rules = [{ type: 'channel', value: 'C1' }, { type: 'author', value: 'Анна  Смирнова' }];
  assert.equal(isMuted(rules, { channelId: 'c1' }), true);
  assert.equal(isMuted(rules, { channelId: 'C2', author: 'анна смирнова' }), true);
  assert.equal(isMuted(rules, { channelId: 'C2', author: '' }), false);
  assert.equal(isMuted([{ type: 'author', value: '' }], { author: '' }), false);
});
