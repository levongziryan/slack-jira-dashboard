import { prisma } from '@/lib/prisma';
import { llmCostUsd } from '@/lib/llm-prices';

export type LlmTask = 'promises' | 'status' | 'report' | 'test';

// Прибавляет расход одного вызова к строке за день. Сбой записи не должен ломать вызов модели.
export async function recordLlmUsage(userId: string | undefined, task: LlmTask, model: string, usage: any): Promise<void> {
  const input = Number(usage?.input_tokens) || 0;
  const output = Number(usage?.output_tokens) || 0;
  if (!userId || input + output === 0) return;
  const day = new Date().toISOString().slice(0, 10);
  const cost = llmCostUsd(model, input, output);
  try {
    await prisma.$executeRaw`
      INSERT INTO "LlmUsage" ("userId", "day", "task", "model", "calls", "inputTokens", "outputTokens", "costUsd")
      VALUES (${userId}, ${day}, ${task}, ${model}, 1, ${input}::int, ${output}::int, ${cost}::double precision)
      ON CONFLICT ("userId", "day", "task", "model") DO UPDATE SET
        "calls" = "LlmUsage"."calls" + 1,
        "inputTokens" = "LlmUsage"."inputTokens" + EXCLUDED."inputTokens",
        "outputTokens" = "LlmUsage"."outputTokens" + EXCLUDED."outputTokens",
        "costUsd" = CASE WHEN EXCLUDED."costUsd" IS NULL THEN "LlmUsage"."costUsd"
                         ELSE COALESCE("LlmUsage"."costUsd", 0) + EXCLUDED."costUsd" END`;
  } catch (e: any) {
    console.error('[llm-usage] расход не записан:', e?.message ?? e);
  }
}
