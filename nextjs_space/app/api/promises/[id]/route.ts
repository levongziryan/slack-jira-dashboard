export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { applyPromisePatch, patchError } from '@/lib/promise-patch';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const error = body ? patchError(body) : 'Неверный запрос';
  if (error) return NextResponse.json({ error }, { status: 400 });

  const result = await applyPromisePatch(session.user.id, id, body);
  if (!result) return NextResponse.json({ error: 'Обещание не найдено' }, { status: 404 });
  return NextResponse.json(result);
}
