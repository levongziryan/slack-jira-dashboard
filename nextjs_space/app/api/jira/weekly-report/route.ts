export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getJiraConfig } from '@/lib/config';
import { fetchWeeklyActivity, jiraBaseUrl } from '@/lib/jira';
import { llmChatCompletion } from '@/lib/llm';
import { readCache, writeCache } from '@/lib/jira-cache';
import { personalize } from '@/lib/names';
import { logError } from '@/lib/error-log';
import { runMaybeAsJob } from '@/lib/jobs';
import { getOwnerNames } from '@/lib/config';

interface ReportIssue {
  key: string;
  summary: string;
  status: string;
  statusChange: string;
  activity: string;
  nextAction: string;
}
interface ReportSection {
  project: string;
  issues: ReportIssue[];
}

async function generate(userId: string, days: number): Promise<NextResponse> {
  const jiraCfg = await getJiraConfig(userId);
  if (!jiraCfg) {
    return NextResponse.json({ error: 'Jira не настроена (раздел "Подключения")' }, { status: 400 });
  }
  const projectLabel = jiraCfg.reportProjects.join(', ') || 'Jira';

  try {
    const issues = await fetchWeeklyActivity(days, userId);

    if (issues.length === 0) {
      return NextResponse.json({ sections: [], baseUrl: await jiraBaseUrl(userId), total: 0, generatedAt: new Date().toISOString() });
    }

    // Имена людей из данных Jira: по ним остальных сокращаем до «И.Фамилия», а владельца заменяем на «я».
    const peopleNames = [...new Set<string>(issues.flatMap((i: any) => [
      i.assignee, i.reporter,
      ...(i.recentComments ?? []).map((c: any) => c.author),
      ...(i.recentChanges ?? []).map((c: any) => c.author),
    ]).filter(Boolean))];
    const owner = await getOwnerNames(userId);
    const fix = (t: string) => personalize(t ?? '', peopleNames, owner.variants);

    // Prepare structured data for LLM — ALL comments per issue, not just the last
    const issueBlocks = issues.map((i: any) => {
      const statusChanges = (i.recentChanges ?? [])
        .flatMap((c: any) => (c.items ?? []).filter((it: any) => it.field === 'status'))
        .map((it: any) => `${it.from} → ${it.to}`)
        .join('; ');

      const allChanges = (i.recentChanges ?? [])
        .map((c: any) => {
          const items = (c.items ?? []).map((it: any) => `${it.field}: ${it.from || 'нет'} → ${it.to || 'нет'}`).join(', ');
          return `  [${c.date?.slice(0, 10)} ${c.author}] ${items}`;
        }).join('\n');

      const allComments = (i.recentComments ?? [])
        .map((c: any) => `  [${c.date?.slice(0, 10)} ${c.author}]: ${c.body}`)
        .join('\n');

      return [
        `=== ${i.key} | ${i.summary}`,
        `Статус: ${i.status} | Смена статуса: ${statusChanges || 'нет'} | Срок: ${i.duedate || 'нет'}`,
        allChanges ? `Изменения:\n${allChanges}` : 'Изменения: нет',
        allComments ? `Комментарии за период:\n${allComments}` : 'Комментарии: нет',
      ].join('\n');
    });

    // Send ALL issues in one LLM call — data is now per-issue blocks with full comment threads
    const allSections: ReportSection[] = [];

    // Split into chunks of ~7 issues (each block is large now with full comments)
    const chunkSize = 7;
    for (let i = 0; i < issueBlocks.length; i += chunkSize) {
      const chunk = issueBlocks.slice(i, i + chunkSize);
      const prompt = `Ты формируешь отчёт по задачам Jira за выбранный период. Ниже для каждой задачи — ВСЕ комментарии и изменения за период.

ПРАВИЛА:
1. Анализируй ВСЮ ХРОНОЛОГИЮ комментариев за период, не только последний. Итог должен отражать полную картину: что происходило, какие были этапы, чем закончилось.
2. Пиши утвердительным языком от первого лица множественного числа: "Провели...", "Обсудили...", "Запросили...", "Получили ответ...", "Согласовали...".
3. ЗАПРЕЩЕНЫ абстракции: "указано", "отмечено", "зафиксировано", "имеется". Пиши конкретные действия.
4. В activity включай ВСЕ существенные пункты из комментариев — не пропускай отдельные темы (юристы, канал связи, тестовый контур и т.д.).
5. nextAction — план дальнейших действий, который СЛЕДУЕТ из контекста комментариев:
   - Если кто-то написал "ожидаю информацию от X" и ответа от X в комментариях нет — пиши "Уточнить у X статус / запросить обратную связь".
   - Если обозначены конкретные следующие шаги — перечисли их.
   - Если из контекста ничего не следует — "Нет данных".

Для каждой задачи укажи:
- key: ключ задачи
- summary: название (из данных)
- status: текущий статус в Jira
- statusChange: смена статуса за период ("Переведена: X → Y") или "Без изменений"
- activity: итоговый статус за период по ВСЕМ комментариям (3-5 предложений утвердительным языком, перечисляя все существенные пункты)
- nextAction: конкретный план следующих шагов, вытекающий из комментариев

ИМЕНА: если действие совершил ${owner.primary || 'автор отчёта'}, пиши от первого лица («я»), а не по имени. Остальных людей пиши в виде «И.Фамилия» (например, «Т.Тажетдинов»), без полного имени.

Ответь строго в JSON:
{"sections":[{"project":"","issues":[{"key":"","summary":"","status":"","statusChange":"","activity":"","nextAction":""}]}]}

Данные:
${chunk.join('\n\n')}`;

      const llmRes = await llmChatCompletion({
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
        max_tokens: 12000,
        response_format: { type: 'json_object' },
      }, userId, 'report', 'reports');

      if (!llmRes.ok) {
        await logError(userId, 'jira/отчёт: LLM', `HTTP ${llmRes.status}`, await llmRes.text().catch(() => ''));
        // Fallback: return raw data without LLM
        return NextResponse.json(buildFallbackReport(issues, await jiraBaseUrl(userId)));
      }

      const llmData = await llmRes.json();
      const content = llmData.choices?.[0]?.message?.content ?? '{}';
      try {
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed.sections)) {
          for (const sec of parsed.sections) {
            for (const it of sec?.issues ?? []) {
              it.activity = fix(it.activity);
              it.nextAction = fix(it.nextAction);
              it.statusChange = fix(it.statusChange);
              it.summary = fix(it.summary);
            }
          }
          allSections.push(...parsed.sections);
        }
      } catch {
        await logError(userId, 'jira/отчёт: LLM', 'Не удалось разобрать ответ модели', content.slice(0, 2000));
      }
    }

    // Раскладываем задачи по проектам (название проекта берём из данных Jira, а не из ответа модели)
    const allIssues = allSections.flatMap(s => s.issues);
    const projByKey = new Map<string, string>(issues.map((i: any) => [i.key, i.project || i.projectKey || projectLabel]));

    return NextResponse.json({
      sections: groupByProject(allIssues, projByKey, projectLabel),
      baseUrl: await jiraBaseUrl(userId),
      total: issues.length,
      generatedAt: new Date().toISOString(),
    });
  } catch (e: any) {
    await logError(userId, 'jira/отчёт', e);
    return NextResponse.json({ error: e.message }, { status: 502 });
  }
}

function groupByProject(list: ReportIssue[], projByKey: Map<string, string>, fallbackLabel: string): ReportSection[] {
  const map = new Map<string, ReportIssue[]>();
  for (const it of list) {
    const p = projByKey.get(it.key) || fallbackLabel;
    if (!map.has(p)) map.set(p, []);
    map.get(p)!.push(it);
  }
  return [...map].map(([project, issues]) => ({ project, issues }));
}

function buildFallbackReport(issues: any[], base: string) {
  const projByKey = new Map<string, string>(issues.map((i: any) => [i.key, i.project || i.projectKey || 'Jira']));
  const fallbackIssues: ReportIssue[] = issues.map((i: any) => {
    const sc = (i.recentChanges ?? [])
      .flatMap((c: any) => (c.items ?? []).filter((it: any) => it.field === 'status'))
      .map((it: any) => `Переведена: ${it.from} → ${it.to}`)
      .join('; ');
    const lc = (i.recentComments ?? []).slice(-1)[0];
    return {
      key: i.key,
      summary: i.summary,
      status: i.status,
      statusChange: sc || 'Без изменений',
      activity: lc ? `${lc.author}: ${lc.body.slice(0, 200)}` : 'Нет активности',
      nextAction: 'Нет данных',
    };
  });
  return {
    sections: groupByProject(fallbackIssues, projByKey, 'Jira'),
    baseUrl: base,
    total: issues.length,
    generatedAt: new Date().toISOString(),
    fallback: true,
  };
}

// Последний сформированный отчёт из базы. В Jira и в модель не обращается.
export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const saved = await readCache<any>(session.user.id, 'report');
    return NextResponse.json({ report: saved?.data ?? null });
  } catch (e: any) {
    await logError(session.user.id, 'jira/отчёт (кэш)', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// Формирование отчёта: только по кнопке "Сгенерировать отчёт".
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const days = Math.min(30, Math.max(1, parseInt(String(body?.days ?? 7), 10) || 7));
  const uid = session.user.id;
  return runMaybeAsJob(req, uid, 'jira-report', () => generateAndSave(uid, days));
}

async function generateAndSave(uid: string, days: number): Promise<Response> {
  const res = await generate(uid, days);
  if (res.ok) {
    try {
      const data = await res.clone().json();
      await writeCache(uid, 'report', { ...data, days });
    } catch (e: any) {
      await logError(uid, 'jira/отчёт: сохранение', e);
    }
  }
  return res;
}
