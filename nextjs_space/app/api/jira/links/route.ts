export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/error-log';
import { createIssue, issueTypes, jiraErrorText, jiraProjects, linkedIssues } from '@/lib/jira-links';

const PROJECT = /^[A-Z][A-Z0-9_]{1,19}$/;

// ?ids=...: задачи показанных обещаний. ?create=1: проекты для новой задачи. ?project=KEY: её типы.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;
  const q = req.nextUrl.searchParams;
  const project = q.get('project') ?? '';
  try {
    if (project) {
      if (!PROJECT.test(project)) return NextResponse.json({ error: 'Неверный ключ проекта' }, { status: 400 });
      return NextResponse.json({ types: await issueTypes(userId, project) });
    }
    if (q.get('create')) return NextResponse.json({ projects: await jiraProjects(userId) });
    const ids = (q.get('ids') ?? '').split(',').filter(Boolean).slice(0, 300);
    const rows = await prisma.promise.findMany({
      where: { userId, id: { in: ids } },
      select: { id: true, jiraKey: true, action: true, sourceText: true, permalink: true },
    });
    return NextResponse.json(await linkedIssues(userId, rows));
  } catch (e: any) {
    await logError(userId, 'jira/связь с обещаниями', e);
    return NextResponse.json({ error: jiraErrorText(String(e?.message ?? e)) }, { status: 502 });
  }
}

// Создаёт задачу Jira из обещания и запоминает её ключ. Только по кнопке пользователя.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = session.user.id;
  const body = await req.json().catch(() => ({}));
  const project = String(body?.project ?? '');
  const type = String(body?.type ?? '').trim();
  const summary = String(body?.summary ?? '').replace(/\s+/g, ' ').trim();
  if (!PROJECT.test(project) || !type) return NextResponse.json({ error: 'Выберите проект и тип задачи' }, { status: 400 });
  if (!summary || summary.length > 255) return NextResponse.json({ error: 'Название задачи: от 1 до 255 символов' }, { status: 400 });

  const key = { userId_id: { userId, id: String(body?.promiseId ?? '') } };
  const promise = await prisma.promise.findUnique({ where: key });
  if (!promise) return NextResponse.json({ error: 'Обещание не найдено' }, { status: 404 });
  if (promise.jiraKey) return NextResponse.json({ error: `У обещания уже есть задача ${promise.jiraKey}` }, { status: 409 });

  let issueKey: string;
  try {
    issueKey = await createIssue(userId, { project, type, summary, description: String(body?.description ?? '').slice(0, 10_000), assignToMe: !!body?.assignToMe });
  } catch (e: any) {
    const error = jiraErrorText(String(e?.message ?? e));
    await logError(userId, 'jira/создание задачи', error);
    return NextResponse.json({ error }, { status: 502 });
  }
  await prisma.promise.update({ where: key, data: { jiraKey: issueKey } });
  return NextResponse.json({ key: issueKey }, { status: 201 });
}
