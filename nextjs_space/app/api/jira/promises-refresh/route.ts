export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import { NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { prisma } from '@/lib/prisma';
import { getJiraConfig, getSuggestLevels, getSyncSince } from '@/lib/config';
import { searchIssues, jiraBaseUrl } from '@/lib/jira';
import { loadAnalyzedSet, markAnalyzed } from '@/lib/analyzed';
import { detectPromises, type DetectItem } from '@/lib/promise-detect';
import { suggestOff } from '@/lib/suggest-levels';
import { isMuted, loadSuggestRules } from '@/lib/suggest-rules';
import { logError } from '@/lib/error-log';
import { runMaybeAsJob } from '@/lib/jobs';
import { requestUserId } from '@/lib/internal-auth';

const MAX_PER_RUN = 40;
const clean = (t: string) => (t ?? '').replace(/\{code[^}]*\}[\s\S]*?\{code\}/g, ' ').replace(/\s+/g, ' ').trim();

// Обещания и договорённости из открытых задач Jira (проекты из настроек), где я постановщик, исполнитель или наблюдатель.
export async function POST(req: Request) {
  // сессия браузера или внутренний вызов автообновления
  const uid = await requestUserId(req);
  if (!uid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return runMaybeAsJob(req, uid, 'jira-promises', () => refreshJiraPromises(uid));
}

async function refreshJiraPromises(uid: string): Promise<Response> {
  try {
    const cfg = await getJiraConfig(uid);
    if (!cfg) return NextResponse.json({ ok: true, available: false, suggested: 0, analyzed: 0 });
    const levels = await getSuggestLevels('jira', uid);
    if (suggestOff(levels)) return NextResponse.json({ ok: true, available: true, disabled: true, suggested: 0, analyzed: 0 });

    const proj = cfg.tasksProjects.length ? ` AND project in (${cfg.tasksProjects.join(',')})` : '';
    // Дата начала загрузки из настроек: задачи без изменений с этой даты и тексты раньше неё не берутся.
    const since = await getSyncSince('jira', uid);
    const sinceIso = since ? since.toISOString().slice(0, 10) : '';
    const upd = sinceIso ? ` AND updated >= "${sinceIso}"` : '';
    const jql = `(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) AND statusCategory != Done${proj}${upd} ORDER BY updated DESC`;
    const fresher = (iso?: string) => !since || (!!iso && new Date(iso).getTime() >= since.getTime());
    const issues: any[] = [];
    for (let start = 0; start < 300; start += 100) {
      const d = await searchIssues(jql, start, 100, '', 'key,summary,description,comment,reporter,assignee,project,created', uid);
      issues.push(...(d.issues ?? []));
      if ((d.issues ?? []).length < 100 || issues.length >= (d.total ?? 0)) break;
    }
    const base = await jiraBaseUrl(uid);

    // Единицы анализа: описание (id зависит от текста, правка описания анализируется заново) и каждый комментарий.
    type Unit = { aid: string; pid: string; key: string; project: string; where: string; author: string; date: string; text: string; link: string; commentId: string };
    const units: Unit[] = [];
    for (const is of issues) {
      const f = is.fields ?? {};
      const where = `${is.key} ${f.summary ?? ''}`.trim();
      const desc = clean(f.description ?? '');
      if (desc.length >= 20 && fresher(f.created)) {
        const h = createHash('sha1').update(desc).digest('hex').slice(0, 10);
        units.push({ aid: `jd-${is.key}-${h}`, pid: `${is.key}-d${h}`, key: is.key, project: f.project?.key ?? '', where, author: f.reporter?.displayName ?? '', date: f.created ?? '', text: desc.slice(0, 1500), link: `${base}/browse/${is.key}`, commentId: '' });
      }
      for (const c of f.comment?.comments ?? []) {
        const t = clean(c.body ?? '');
        if (t.length < 15 || !fresher(c.created)) continue;
        units.push({ aid: `jc-${is.key}-${c.id}`, pid: `${is.key}-c${c.id}`, key: is.key, project: f.project?.key ?? '', where, author: c.author?.displayName ?? '', date: c.created ?? '', text: t.slice(0, 1200), link: `${base}/browse/${is.key}?focusedCommentId=${c.id}`, commentId: String(c.id) });
      }
    }

    const done = await loadAnalyzedSet(uid, units.map((u) => u.aid));
    const muteRules = await loadSuggestRules(uid, 'jira');
    const fresh = units.filter((u) => !done.set.has(u.aid) && !isMuted(muteRules, { channelId: u.project, author: u.author })).sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_PER_RUN);
    if (fresh.length === 0) return NextResponse.json({ ok: true, available: true, suggested: 0, analyzed: 0 });

    const items: DetectItem[] = fresh.map((u, i) => ({ i, where: u.where, author: u.author, date: u.date, text: u.text }));
    const det = await detectPromises(items, 'jira', uid, levels);
    if (det.error) return NextResponse.json({ ok: false, error: det.error }, { status: 502 });

    let suggested = 0;
    for (const [iStr, d] of Object.entries(det.out)) {
      const u = fresh[Number(iStr)];
      if (!u) continue;
      const incoming = d.direction === 'incoming';
      const id = `${incoming ? 'JI' : 'J'}-${u.pid}`;
      await prisma.promise.upsert({
        where: { userId_id: { userId: uid, id } },
        update: {},
        create: {
          userId: uid,
          id,
          ts: u.commentId || u.pid,
          datetime: u.date ? new Date(u.date) : new Date(),
          channel: u.key,
          channelId: u.project,
          toWhom: incoming ? 'мне' : d.who || u.key,
          author: u.author,
          action: d.action,
          why: d.why,
          condition: d.condition,
          deadline: d.deadline,
          ask: d.ask, // в Jira вопрос предлагается сразу: ответа здесь не ждут в переписке
          status: 'suggested',
          sourceText: u.text.slice(0, 600),
          permalink: u.link,
          priority: false,
          note: `Авто-определение (Jira${incoming ? ', входящее' : ''}), уверенность ${(d.confidence * 100).toFixed(0)}%`,
        },
      });
      suggested++;
    }
    await markAnalyzed(uid, fresh.filter((_, i) => det.okIdx.has(i)).map((u) => u.aid));
    return NextResponse.json({ ok: true, available: true, suggested, analyzed: fresh.length });
  } catch (e: any) {
    await logError(uid, 'jira/обещания', e);
    return NextResponse.json({ ok: false, error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
