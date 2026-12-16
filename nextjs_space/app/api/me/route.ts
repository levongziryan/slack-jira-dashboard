export const dynamic = 'force-dynamic';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getOwnerNames } from '@/lib/config';

// Имя владельца для замены на «я» в интерфейсе (настройка "Ваше имя" или имя учётной записи).
export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const owner = await getOwnerNames(session.user.id);
  return NextResponse.json({ ownerNames: owner.variants, ownerName: owner.primary });
}
